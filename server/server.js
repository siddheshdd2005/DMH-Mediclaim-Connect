import express from 'express';
import crypto from 'node:crypto';
import cors from 'cors';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { fileURLToPath } from 'url';
import { dataStore } from './dataStore.js';
import { auditLogger } from './services/auditLogger.js';
import { whatsappService } from './services/whatsappService.js';
import { WhatsAppInbox } from './services/whatsappInbox.js';
import { archiveBuffer, attachmentName, discardAttachment } from './services/attachmentArchive.js';
import { reserveReply, recordReplyResult } from './services/replyOperations.js';
import { getProjectStorageStatus, isExpiredDocument, listExpiredDocuments, retentionDays, startStorageMaintenance } from './services/storageMaintenance.js';
import { convertDocumentToPdf } from './services/documentPrint.js';
import { attachmentPrintKind } from './printFormats.js';
import { outlookService } from './services/outlookService.js';
import { subscriptionService } from './services/subscriptionService.js';
import { mailDispatcher } from './services/mailDispatcher.js';
import { db, DB_PATH } from './db/database.js';
import { authService, validNewPassword } from './services/authService.js';
import { getDashboardUser, normalizeEmployeeId, previewAccounts } from './roles.js';
import { isolatePreviewNetwork, liveMessagingEnabled, localPreviewMessage } from './runtimeMode.js';
import { getReplyMediaFormat, maxReplyMediaBytes, maxReplyCaptionLength } from './whatsappReplyMedia.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.join(__dirname, '..', 'dist');
const MEDIA_DIR = path.join(__dirname, 'data', 'media_archive');
if (!fs.existsSync(MEDIA_DIR)) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

const app = express();
const PORT = Number(process.env.PORT || 3001);
const previewWebhookKey = liveMessagingEnabled ? null : crypto.randomUUID();
isolatePreviewNetwork(PORT);

function requireLiveMessaging(req, res, next) {
  if (liveMessagingEnabled) return next();
  return res.status(503).json({ success: false, code: 'LOCAL_PREVIEW', error: localPreviewMessage });
}

function requireMessagingWebhook(req, res, next) {
  if (liveMessagingEnabled || (previewWebhookKey && req.method === 'POST'
    && req.socket.remoteAddress === '127.0.0.1'
    && req.get('x-dmh-preview-webhook') === previewWebhookKey)) return next();
  return res.status(403).json({ success: false, code: 'LOCAL_PREVIEW', error: localPreviewMessage });
}

const previewWhatsAppPhoneId = 'dmh-preview';


// Trust reverse proxies (DuckDNS / Nginx / Cloudflare)
app.set('trust proxy', true);

// Middleware
app.use(cors());
// Bound concurrent webhook bodies and dashboard uploads before their parsers read them.
function limitConcurrent(limit) {
  let active = 0;
  return (req, res, next) => {
    if (active >= limit) return res.set('Retry-After', '2').status(503).json({ error: 'Bridge busy. Please try again.' });
    active++;
    res.once('close', () => { active--; });
    next();
  };
}

const limitIntake = limitConcurrent(24);
const limitReplies = limitConcurrent(4);
const limitDatabaseExports = limitConcurrent(1);
const limitLogins = limitConcurrent(2);
const limitStaffChanges = limitConcurrent(2);
let runningReplies = 0;
const webhookJson = express.json({ limit: '4mb', verify: (req, res, buffer) => { req.rawBody = buffer; } });
const apiJson = express.json({ limit: '25mb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/webhooks/whatsapp') {
    return limitIntake(req, res, () => webhookJson(req, res, next));
  }
  if (req.method === 'POST' && req.path === '/api/conversations/reply') {
    return limitReplies(req, res, () => apiJson(req, res, next));
  }
  return apiJson(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// ─── AUTHENTICATION & RBAC MIDDLEWARES ───────────────────────────────────────
async function getSessionAccount(session) {
  const account = session && await db.getUserById(session.id);
  if (!account || account.temporary_password_expires_at !== null
    || account.session_version !== (session.sessionVersion ?? 0)
    || (session.email !== undefined && account.email !== session.email)) return null;
  return account;
}

async function requireAuth(req, res, next) {
  const token = authService.extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Session authentication required', code: 'AUTH_REQUIRED' });
  }

  const session = authService.verifyToken(token);
  const account = await getSessionAccount(session);
  const user = getDashboardUser(account);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized: Session invalid or expired', code: 'INVALID_TOKEN' });
  }

  req.user = { ...user, exp: session.exp, sessionVersion: account.session_version };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.permissions.includes('config')) {
    return res.status(403).json({ error: 'Forbidden: Super Administrator privileges required', code: 'FORBIDDEN' });
  }
  next();
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized: Session authentication required', code: 'AUTH_REQUIRED' });
    }
    const perms = Array.isArray(req.user.permissions) ? req.user.permissions : [];
    if (perms.includes(permission)) {
      return next();
    }
    return res.status(403).json({
      error: `Forbidden: '${permission}' privilege required for this clinical action`,
      code: 'PERMISSION_DENIED',
      required: permission
    });
  };
}

function departmentConfig(config) {
  return { slaResponseMinutes: config.slaResponseMinutes };
}

const MEDIA_COOKIE = 'dmh_media_session';

function mediaCookieOptions(req) {
  return { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api/media' };
}

function setMediaSession(req, res, user) {
  if (!Number.isSafeInteger(user?.exp) || user.exp <= Date.now()) return;
  res.set('Cache-Control', 'private, no-store');
  res.cookie(MEDIA_COOKIE, authService.generateMediaSession(user), {
    ...mediaCookieOptions(req),
    expires: new Date(user.exp)
  });
}

async function requireMediaAccess(req, res, next) {
  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  const filename = req.params.filename;
  if (filename === '.' || filename === '..' || /[\\/\x00]/.test(filename)) {
    return res.status(404).json({ error: 'Media file not found' });
  }
  const fileToken = authService.extractToken(req);
  const cookie = req.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${MEDIA_COOKIE}=`))?.slice(MEDIA_COOKIE.length + 1);
  const session = fileToken ? authService.verifyToken(fileToken) : authService.verifyMediaSession(cookie);
  const allowed = session
    ? Boolean(await getSessionAccount(session))
    : Boolean(fileToken && (authService.verifyMediaAccess(fileToken, filename)
      || (authService.verifyMediaAccess(fileToken, filename, true)
        && !await db.get('SELECT 1 FROM attachment_names WHERE filename = ?', [filename]))));
  if (!allowed) {
    return res.status(401).json({ error: 'Unauthorized: A valid session or media token is required', code: 'UNAUTHORIZED' });
  }
  if (await isExpiredDocument(filename)) {
    return res.status(410).json({ error: `Attachment expired after ${retentionDays} days.`, code: 'ATTACHMENT_EXPIRED' });
  }
  next();
}

// ─── AUTHENTICATION API ENDPOINTS ─────────────────────────────────────────────
// Temporary reviewer access. The private link never exposes existing account passwords.
if (!liveMessagingEnabled) {
  app.get('/api/auth/preview-accounts', (req, res) => {
    res.removeHeader('Access-Control-Allow-Origin');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store');
    res.json(previewAccounts.map(({ role, email, employeeId, password }) => ({ role, email, employeeId, password })));
  });
}

const previewFile = path.join(__dirname, '..', '.dmh-deploy', 'dashboard-preview.json');

function activeDashboardPreview() {
  if (!liveMessagingEnabled) return null;
  try {
    const preview = JSON.parse(fs.readFileSync(previewFile, 'utf8'));
    return Date.now() < preview.expiresAt && typeof preview.key === 'string' ? preview : null;
  } catch {
    return null;
  }
}

function matchPreviewSecret(supplied, expected) {
  if (typeof supplied !== 'string' || typeof expected !== 'string' || supplied.length !== expected.length) return false;
  const input = Buffer.from(supplied);
  const secret = Buffer.from(expected);
  return input.length === secret.length && crypto.timingSafeEqual(input, secret);
}

function previewPassword(preview, accountId) {
  return crypto.createHmac('sha256', preview.key).update(`dashboard-preview:${accountId}`).digest('base64url');
}

app.post('/api/auth/preview-accounts', async (req, res) => {
  res.removeHeader('Access-Control-Allow-Origin');
  res.set('Cache-Control', 'private, no-store');
  const preview = activeDashboardPreview();
  const onLoopback = /^(::1|(::ffff:)?127\.0\.0\.1)$/.test(req.socket.remoteAddress || '');
  if ((!req.secure && !onLoopback) || !preview
    || !matchPreviewSecret(req.get('Authorization'), `Preview ${preview.key}`)) return res.sendStatus(404);

  const accounts = await Promise.all(preview.accounts.map(async ({ id, role }) => {
    const user = await db.getUserById(id);
    if (user?.role !== role || user.session_version !== 0 || user.temporary_password_expires_at !== null) return null;
    return { role, email: user.email, employeeId: user.employee_id, password: previewPassword(preview, id) };
  }));
  if (accounts.some(account => !account)) return res.sendStatus(404);
  res.json(accounts);
});

function sendSession(req, res, user, version) {
  const token = authService.generateToken(user, version);
  setMediaSession(req, res, authService.verifyToken(token));
  res.json({ success: true, token, user });
}

const passwordRules = 'Use 8 to 128 characters without spaces at the beginning or end.';
const temporaryExpired = 'This temporary password expired. Ask your administrator for a new one.';

app.post('/api/auth/login', limitLogins, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { employeeId, password, newPassword } = req.body || {};
    const identifier = normalizeEmployeeId(employeeId);
    if (!identifier || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, error: 'A valid DMH Employee ID and password are required.' });
    }

    const account = await db.getUserByEmployeeId(identifier);
    const user = getDashboardUser(account);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid credentials. User account not found.' });
    }

    // Verify password against stored PBKDF2 hash (SHA-512)
    const preview = activeDashboardPreview();
    const defaultCredentials = account.session_version === 0 && account.temporary_password_expires_at === null;
    const temporaryAccess = defaultCredentials && preview?.accounts.some(entry => entry.id === account.id && entry.role === account.role)
      && matchPreviewSecret(password, previewPassword(preview, account.id));
    const isLocalAlias = defaultCredentials && !liveMessagingEnabled && user.role === 'admin' && user.email === previewAccounts[0].email
      && ['admin123', 'master123', 'admin'].includes(password);
    const isValid = temporaryAccess || isLocalAlias || await authService.verifyPassword(password, account.password_hash, account.salt);
    if (!isValid) {
      return res.status(401).json({ success: false, error: 'Invalid credentials. Incorrect password.' });
    }

    if (account.temporary_password_expires_at !== null) {
      if (account.temporary_password_expires_at <= Date.now()) {
        return res.status(401).json({ success: false, code: 'TEMPORARY_PASSWORD_EXPIRED', error: temporaryExpired });
      }
      if (newPassword === undefined) return res.json({ success: true, passwordSetupRequired: true });
      if (!validNewPassword(newPassword) || newPassword === password) {
        return res.status(400).json({ success: false, error: 'Choose a different password. ' + passwordRules });
      }
      const credentials = await authService.hashNewPassword(newPassword);
      if (!await db.setPersonalPassword(account, credentials)) {
        return res.status(409).json({ success: false, code: 'PASSWORD_SETUP_RESTART', error: 'Password setup changed or expired. Please sign in again.' });
      }
      account.session_version++;
    } else if (newPassword !== undefined) {
      return res.status(409).json({ success: false, code: 'PASSWORD_SETUP_RESTART', error: 'This account no longer needs setup. Please sign in.' });
    }
    if (!await db.updateUserLastLogin(account)) {
      return res.status(409).json({ success: false, code: 'PASSWORD_SETUP_RESTART', error: 'Your credentials changed. Please sign in again.' });
    }
    sendSession(req, res, user, account.session_version);
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, error: 'Could not sign in. Please try again.' });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  setMediaSession(req, res, req.user);
  const { sessionVersion, ...user } = req.user;
  res.json({ success: true, user });
});

app.post('/api/auth/password', requireAuth, limitLogins, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword || !validNewPassword(newPassword)
    || newPassword === currentPassword) {
    return res.status(400).json({ success: false, error: 'Enter your current password and choose a different password. ' + passwordRules });
  }
  const account = await getSessionAccount(req.user);
  if (!account) return res.status(401).json({ success: false, code: 'INVALID_TOKEN', error: 'Please sign in again.' });
  if (!await authService.verifyPassword(currentPassword, account.password_hash, account.salt)) {
    return res.status(400).json({ success: false, error: 'The current password is incorrect.' });
  }
  const credentials = await authService.hashNewPassword(newPassword);
  if (!await db.setPersonalPassword(account, credentials)) {
    return res.status(409).json({ success: false, error: 'Your credentials changed. Please sign in again.' });
  }
  closeAccountStreams(account.id);
  sendSession(req, res, getDashboardUser(account), account.session_version + 1);
});

app.get('/api/auth/users', requireAuth, requirePermission('manage_staff'), async (req, res) => {
  try {
    const users = await db.listUsers();
    const sanitized = users.map(getDashboardUser).filter(user => user
      && (req.user.role === 'admin' || user.role === 'staff'));
    res.json({ success: true, users: sanitized });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to list hospital staff: ' + err.message });
  }
});

app.post('/api/auth/users', requireAuth, requirePermission('manage_staff'), limitStaffChanges, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { name, email, employeeId, role = 'staff' } = req.body || {};
  if (role !== 'staff' && (role !== 'mediclaim_admin' || req.user.role !== 'admin')) {
    return res.status(403).json({ error: 'Your role cannot create this account.' });
  }
  const normalizedId = normalizeEmployeeId(employeeId);
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedId) {
    return res.status(400).json({ error: 'Enter a valid DMH employee ID.' });
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 128
    || normalizedEmail.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return res.status(400).json({ error: 'Enter a name and a valid work email.' });
  }
  const { password, ...credentials } = await authService.createTemporaryPassword();
  const result = await db.createEmployee({
    employeeId: normalizedId, email: normalizedEmail, name: name.trim(), role, ...credentials
  });
  if (result === 'employeeId') return res.status(409).json({ error: 'This employee ID is already registered.' });
  if (result === 'restoreRole') {
    return res.status(409).json({ error: 'This ID belongs to a removed account. An authorized administrator can restore it with its original role.' });
  }
  return res.status(201).json({
    success: true,
    user: getDashboardUser(await db.getUserById(result)),
    temporaryPassword: password,
    expiresAt: credentials.expiresAt
  });
});

app.post('/api/auth/users/:id/reset-password', requireAuth, requirePermission('manage_staff'), limitStaffChanges, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const account = await db.getUserById(Number(req.params.id));
  const target = getDashboardUser(account);
  if (!target) return res.status(404).json({ error: 'Active account not found.' });
  const mayResetMediclaim = req.user.role === 'admin';
  if (target.role === 'admin' || (target.role === 'mediclaim_admin' && !mayResetMediclaim)) {
    return res.status(403).json({ error: 'Your role cannot reset this password.' });
  }
  const { password, ...credentials } = await authService.createTemporaryPassword();
  if (!await db.resetEmployeePassword(account, mayResetMediclaim, credentials)) {
    return res.status(409).json({ error: 'This account changed. Reload the Staff Registry and try again.' });
  }
  closeAccountStreams(target.id);
  return res.json({ success: true, temporaryPassword: password, expiresAt: credentials.expiresAt });
});

app.delete('/api/auth/users/:id', requireAuth, requirePermission('manage_staff'), async (req, res) => {
  const targetId = Number(req.params.id);
  const target = getDashboardUser(await db.getUserById(targetId));
  if (!target) return res.status(404).json({ error: 'Active account not found.' });
  if (target.role === 'admin' || (target.role === 'mediclaim_admin' && req.user.role !== 'admin')) {
    return res.status(403).json({ error: 'Your role cannot remove this account.' });
  }
  if (!await db.removeEmployee(targetId, req.user.role === 'admin')) {
    return res.status(404).json({ error: 'Active account not found.' });
  }
  closeAccountStreams(targetId);
  return res.json({ success: true });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  res.clearCookie(MEDIA_COOKIE, mediaCookieOptions(req));
  res.json({ success: true, message: 'Signed out successfully' });
});

// ─── Real-time Server-Sent Events (SSE) Clients Store ─────────────────────────
let sseClients = [];
function closeAccountStreams(userId) {
  for (const client of sseClients) {
    if (client.user.id === userId) client.res.end();
  }
}
const adminEvents = new Set(['automation_trace', 'automation_trace_cleared', 'integrations_updated']);

function broadcastEvent(type, data) {
  if (!sseClients.length) return;
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const departmentPayload = type === 'config_updated'
    ? `event: ${type}\ndata: ${JSON.stringify(departmentConfig(data))}\n\n`
    : payload;
  sseClients.forEach(client => {
    if (Date.now() >= client.user.exp) {
      client.res.end();
      return;
    }
    const isAdmin = client.user.permissions.includes('config');
    if (adminEvents.has(type) && !isAdmin) return;
    try {
      if (!client.res.write(isAdmin ? payload : departmentPayload)) client.res.destroy();
    } catch (e) {
      console.warn('Failed to push SSE to client:', e);
    }
  });
}

// Keep SSE connections alive with a heartbeat ping every 25 seconds
setInterval(() => {
  sseClients.forEach(client => {
    try {
      if (!client.res.write(': heartbeat\n\n')) client.res.destroy();
    } catch (e) {}
  });
}, 25000);

// ─── SSE Endpoint for Dashboard Frontend (Protected) ─────────────────────────
app.get('/api/events', requireAuth, (req, res) => {

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Prevent Nginx reverse proxy buffering
  if (res.flushHeaders) res.flushHeaders();

  const clientId = Date.now() + Math.random();
  const newClient = { id: clientId, res, user: req.user };
  sseClients.push(newClient);

  // Send initial welcome message
  res.write(`event: connected\ndata: ${JSON.stringify({ message: 'Connected to DMH Live Command Center Stream', clientId })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    liveMessaging: liveMessagingEnabled,
    system: 'DMH Patient Communication Command Center API',
    uptime: process.uptime(),
    activeSseClients: sseClients.length,
    timestamp: new Date().toISOString()
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ─── NATIVE META WHATSAPP CLOUD API WEBHOOKS ──────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

// In-memory ring buffer of recent incoming webhook requests for real-time monitoring
const recentWebhookHits = [];
function recordWebhookHit(method, req, extra = {}) {
  const hit = {
    id: Date.now() + Math.random().toString(36).substring(2, 7),
    timestamp: new Date().toISOString(),
    method,
    ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress,
    userAgent: req.headers['user-agent'] || '',
    query: method === 'GET' ? { mode: req.query['hub.mode'] } : {},
    bodySummary: req.body ? {
      object: req.body.object,
      hasEntry: Array.isArray(req.body.entry),
      field: req.body.entry?.[0]?.changes?.[0]?.field,
      hasMessages: !!req.body.entry?.[0]?.changes?.[0]?.value?.messages,
      hasStatuses: !!req.body.entry?.[0]?.changes?.[0]?.value?.statuses,
      from: req.body.entry?.[0]?.changes?.[0]?.value?.messages?.[0]?.from
    } : null,
    ...extra
  };
  recentWebhookHits.unshift(hit);
  if (recentWebhookHits.length > 50) recentWebhookHits.pop();
  return hit;
}

/**
 * Meta Webhook Handshake Verification
 */
app.get('/api/webhooks/whatsapp', requireMessagingWebhook, (req, res) => {
  const result = whatsappService.verifyWebhook(req.query);
  recordWebhookHit('GET', req, { verification: result });
  if (result.success) {
    console.log(`✅ Meta WhatsApp Webhook Handshake Verified successfully from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress}!`);
    res.setHeader('Content-Type', 'text/plain');
    return res.status(200).send(String(result.challenge));
  }
  console.warn('⚠️ Meta WhatsApp Webhook Verification Failed:', result.error);
  return res.status(403).send('Forbidden');
});

/**
 * Inspect recent webhook hits
 */
app.get('/api/webhooks/whatsapp/recent-hits', requireAuth, requireAdmin, (req, res) => {
  res.json({
    totalTracked: recentWebhookHits.length,
    recentHits: recentWebhookHits
  });
});

/**
 * Inbound WhatsApp Message Receiver
 */
const whatsappInbox = new WhatsAppInbox(processQueuedWhatsApp);

function stableArchiveKey(value) {
  const hex = crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

app.post('/api/webhooks/whatsapp', requireMessagingWebhook, async (req, res) => {
  const { valid } = whatsappService.verifySignature(req.rawBody, req.headers['x-hub-signature-256']);
  if (liveMessagingEnabled && !valid) return res.status(403).json({ error: 'Forbidden: Invalid webhook signature' });

  const { wabaId, phoneNumberId: configuredPhoneNumberId } = whatsappService.getCredentials();
  const phoneNumberId = liveMessagingEnabled ? String(configuredPhoneNumberId).trim() : previewWhatsAppPhoneId;
  const entries = req.body?.object === 'whatsapp_business_account' && Array.isArray(req.body.entry)
    ? req.body.entry : [];
  const messages = [];
  if (phoneNumberId) {
    for (const entry of entries) {
      if (wabaId && String(entry?.id) !== String(wabaId)) continue;
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const value = change?.value;
        if (change?.field !== 'messages' || !Array.isArray(value?.messages)) continue;
        if (value.metadata?.phone_number_id !== phoneNumberId) continue;
        for (const message of value.messages) {
          if (typeof message?.id !== 'string' || !message.id || !/^\d{7,16}$/.test(message.from || '')) continue;
          const parsed = whatsappService.parseInboundPayload({ message, contacts: value.contacts });
          if (parsed) messages.push({ ...parsed, phoneKey: dataStore.normalizePhone(parsed.phone) });
        }
      }
    }
  }

  try {
    await whatsappInbox.enqueue(phoneNumberId, messages, Date.now());
    recordWebhookHit('POST', req, { messageCount: messages.length });
    return res.status(200).json({ status: 'received' });
  } catch (error) {
    whatsappInbox.reportError(error);
    return res.set('Retry-After', '2').status(503).json({ error: 'Could not save webhook. Retry delivery.' });
  }
});

async function processQueuedWhatsApp(job) {
  const parsed = JSON.parse(job.payload);
  let media = null;
  if (parsed.mediaId) {
    const archiveKey = stableArchiveKey(job.channel_id + ':' + parsed.id);
    media = await whatsappService.downloadMedia(parsed.mediaId, parsed.mimeType, parsed.fileName, archiveKey);
    if (!media.success && await whatsappInbox.retryMedia(job, media)) return;
  }

  const oldThread = dataStore.lookupConversation(parsed.phone).conversation;
  let outlook = { success: false };
  try {
    outlook = await mailDispatcher.dispatchToOutlook({
      phone: parsed.phone,
      name: parsed.pushName,
      message: parsed.message,
      hasAttachment: Boolean(media?.success),
      attachmentUnavailable: Boolean(media && !media.success),
      attachmentFileName: media?.attachmentFileName,
      attachmentPath: media?.filePath,
      mimeType: parsed.mimeType,
      outlookThreadId: oldThread?.outlookThreadId,
      outlookMessageId: oldThread?.outlookMessageId
    });
  } catch {
    outlook = { success: false };
  }
  const currentThread = dataStore.lookupConversation(parsed.phone).conversation;
  const sameAnchor = oldThread?.outlookThreadId === currentThread?.outlookThreadId
    && oldThread?.outlookMessageId === currentThread?.outlookMessageId;
  const mediaError = media && !media.success ? media.code : null;
  const committed = await dataStore.commitQueuedInbound(job, {
    phone: parsed.phone,
    name: parsed.pushName,
    timestamp: parsed.timestamp,
    messageText: parsed.message,
    mediaType: parsed.mediaType,
    mediaFilename: media?.success ? media.fileName : '',
    conversationId: outlook.outlookThreadId,
    outlookThreadId: sameAnchor ? outlook.outlookThreadId : '',
    outlookMessageId: sameAnchor ? outlook.outlookMessageId : '',
    deliveryStatus: outlook.skipped ? 'received' : outlook.simulated ? 'simulated' : outlook.success ? 'delivered' : 'failed'
  }, media?.success ? {
    timestamp: parsed.timestamp,
    name: parsed.pushName,
    mediaType: parsed.mediaType,
    filename: media.fileName,
    mimeType: parsed.mimeType,
    caption: parsed.message,
    mediaId: parsed.mediaId,
    sizeEst: media.sizeEst
  } : null, mediaError);
  if (!committed) return;

  broadcastEvent('inbound_message', { phone: parsed.phone, ...committed });
  if (committed.media) broadcastEvent('media_inbound', committed.media);
  const trace = auditLogger.logImmediate('whatsapp_inbound', 'WhatsApp inbound saved',
    mediaError || !outlook.success ? 'WARNING' : 'SUCCESS', Date.now() - job.received_at, {
      messageId: committed.message.id,
      mediaType: parsed.mediaType,
      mediaError,
      mediaRetries: job.media_attempts,
      outlook: outlook.skipped ? 'dashboard_only' : outlook.success ? 'accepted' : 'unavailable'
    });
  broadcastEvent('automation_trace', trace);
}

// ─── NATIVE MICROSOFT 365 OUTLOOK GRAPH WEBHOOKS ──────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Outlook Notifications Receiver (Supports both GET validation and POST notifications)
 */
app.all('/api/webhooks/outlook', requireMessagingWebhook, async (req, res) => {
  // Handshake verification
  if (req.query.validationToken) {
    console.log('✅ Microsoft Graph Webhook Handshake Verified!');
    res.setHeader('Content-Type', 'text/plain');
    return res.status(200).send(req.query.validationToken);
  }

  const { isValidation, token, notifications } = outlookService.handleNotificationWebhook(req.query, req.body);
  if (isValidation) {
    res.setHeader('Content-Type', 'text/plain');
    return res.status(200).send(token);
  }

  // Acknowledge receipt to Microsoft Graph immediately
  res.status(202).send();

  if (!notifications || notifications.length === 0) return;

  await outlookService.pollForReplies();
});

// ═══════════════════════════════════════════════════════════════════════════════
// ─── AUTOMATION STUDIO & LIVE DEBUG CONSOLE ENDPOINTS ─────────────────────────
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Get Overall Automation Engine Status
 */
app.get('/api/automation/status', requireAuth, requireAdmin, async (req, res) => {
  const subStatus = subscriptionService.getStatus();
  const logs = auditLogger.getLogs(50);
  const waCreds = whatsappService.getCredentials();
  const outCreds = outlookService.getCredentials();
  const uncertainReplies = await db.get("SELECT COUNT(*) AS count FROM whatsapp_replies WHERE state = 'uncertain'");

  res.json({
    healthy: true,
    liveMessaging: liveMessagingEnabled,
    inboundQueue: await whatsappInbox.status(),
    uncertainReplies: uncertainReplies.count,
    storage: await getProjectStorageStatus(),
    uptimeSeconds: Math.round(process.uptime()),
    activeSseSessions: sseClients.length,
    whatsapp: {
      configured: !!(waCreds.token && waCreds.phoneNumberId),
      phoneNumberId: waCreds.phoneNumberId ? `${waCreds.phoneNumberId.substring(0, 4)}...` : 'Not Configured',
      webhookUrl: `/api/webhooks/whatsapp`,
      verifyToken: waCreds.verifyToken
    },
    outlook: {
      configured: outlookService.isConnected(),
      mailbox: outCreds.mailboxEmail,
      webhookUrl: `/api/webhooks/outlook`,
      subscription: subStatus
    },
    metrics: {
      totalTraces: logs.length,
      successCount: logs.filter(l => l.status === 'SUCCESS').length,
      warningCount: logs.filter(l => l.status === 'WARNING').length,
      errorCount: logs.filter(l => l.status === 'ERROR').length
    }
  });
});

async function getResolutionActivity(limit = -1) {
  const rows = await db.all(`SELECT trace_id, created_at, metadata FROM audit_traces
    WHERE pipeline = 'conversation_resolved' ORDER BY created_at DESC, rowid DESC LIMIT ?`, [limit]);
  return rows.map(row => ({ ...JSON.parse(row.metadata), id: row.trace_id, timestamp: row.created_at }));
}

/**
 * Get Trace Logs for Live Debugger
 */
app.get('/api/automation/logs', requireAuth, requireAdmin, async (req, res) => {
  const limit = Math.min(100, Math.max(0, Math.trunc(Number(req.query.limit || 50)) || 0));
  const filter = req.query.pipeline || null;
  const logs = auditLogger.getLogs(limit, filter);
  if (!filter || filter === 'ALL' || filter === 'conversation_resolved') {
    for (const resolution of await getResolutionActivity(limit)) {
      logs.push({
        id: resolution.id,
        timestamp: resolution.timestamp,
        pipeline: 'conversation_resolved',
        title: 'Conversation resolved',
        status: 'SUCCESS',
        durationMs: 0,
        steps: [],
        responsePayload: resolution
      });
    }
    logs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }
  res.json(logs.slice(0, limit));
});

/**
 * Clear Trace Logs
 */
app.delete('/api/automation/logs', requireAuth, requireAdmin, (req, res) => {
  auditLogger.clearLogs();
  broadcastEvent('automation_trace_cleared', {});
  res.json({ success: true });
});

/**
 * 1-Click Interactive Test Sandbox
 */
async function simulateWhatsAppWebhook(payload) {
  const { appSecret, wabaId, phoneNumberId: configuredPhoneNumberId } = whatsappService.getCredentials();
  const phoneNumberId = liveMessagingEnabled ? String(configuredPhoneNumberId).trim() : previewWhatsAppPhoneId;
  if (!phoneNumberId) {
    return { ok: false, status: 400, result: { error: 'Set the WhatsApp Phone Number ID before running an inbound test.' } };
  }
  if (liveMessagingEnabled && !appSecret) {
    return { ok: false, status: 503, result: { error: 'Configure a Meta App Secret for signed webhook tests.' } };
  }
  payload.object = 'whatsapp_business_account';
  for (const entry of payload.entry) {
    entry.id = wabaId;
    for (const change of entry.changes) {
      change.field = 'messages';
      change.value.metadata = { ...change.value.metadata, phone_number_id: phoneNumberId };
    }
  }
  const body = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  if (liveMessagingEnabled) {
    const signature = crypto.createHmac('sha256', appSecret).update(body).digest('hex');
    headers['X-Hub-Signature-256'] = 'sha256=' + signature;
  } else {
    headers['X-DMH-Preview-Webhook'] = previewWebhookKey;
  }
  const response = await fetch(`http://127.0.0.1:${PORT}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers,
    body
  });
  return { ok: response.ok, status: response.status, result: await response.json() };
}

app.post('/api/automation/test/:testId', requireAuth, requirePermission('simulator'), async (req, res) => {
  const testId = req.params.testId;

  if (testId === 'inbound_text') {
    const fakeMetaPayload = {
      entry: [{
        changes: [{
          value: {
            messaging_product: 'whatsapp',
            contacts: [{ profile: { name: 'Sunita Patil (Test)' } }],
            messages: [{
              from: '919876543210',
              id: `wam_test_${Date.now()}`,
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'text',
              text: { body: 'Hello Doctor, this is a simulated sandbox patient inquiry. When should I take the morning cardiac tablet?' }
            }]
          }
        }]
      }]
    };

    // Forward to internal webhook handler
    const simulation = await simulateWhatsAppWebhook(fakeMetaPayload);
    return res.status(simulation.status).json({ success: simulation.ok, test: 'Inbound Patient Text', result: simulation.result });
  }

  if (testId === 'inbound_ecg') {
    const fakeMetaPayload = {
      entry: [{
        changes: [{
          value: {
            messaging_product: 'whatsapp',
            contacts: [{ profile: { name: 'Aarav Patel (Test)' } }],
            messages: [{
              from: '919876543210',
              id: `wam_test_ecg_${Date.now()}`,
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'image',
              image: {
                id: 'media_ecg_sample_id_123',
                mime_type: 'image/jpeg',
                caption: 'Attaching my urgent 12-lead ECG reading taken at 11:30 AM.'
              }
            }]
          }
        }]
      }]
    };

    const simulation = await simulateWhatsAppWebhook(fakeMetaPayload);
    return res.status(simulation.status).json({ success: simulation.ok, test: 'Inbound Diagnostic ECG Image', result: simulation.result });
  }

  res.status(400).json({ error: 'Unknown test ID: ' + testId });
});

/**
 * Manual Subscription Renewal
 */
app.post('/api/automation/renew-subscription', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  const result = await subscriptionService.renewNow();
  res.json(result);
});

// ═══════════════════════════════════════════════════════════════════════════════
// ─── CONVERSATIONS, MESSAGES & MEDIA APIS (From Previous Phase) ───────────────
// ═══════════════════════════════════════════════════════════════════════════════

app.get('/api/conversations/lookup', requireAuth, (req, res) => {
  const phone = req.query.phone || req.query.from;
  if (!phone) {
    return res.status(400).json({ error: 'Phone parameter is required', exists: false });
  }

  const result = dataStore.lookupConversation(phone);
  const conv = result.conversation || {};
  res.json({
    exists: result.exists,
    phone: phone,
    "Phone": conv.phone || phone,
    "Name": conv.name || '',
    "Status": conv.status || '',
    "Priority": conv.priority || '',
    "Outlook Thread ID": conv.outlookThreadId || '',
    "Outlook Message ID": conv.outlookMessageId || '',
    conversation: result.conversation
  });
});

// ─── HIGH-SPEED CONSOLIDATED BOOTSTRAP ENDPOINT ──────────────────────────────
app.get('/api/bootstrap', requireAuth, async (req, res) => {
  try {
    const conversations = dataStore.getAllConversations();
    const messages = dataStore.getAllMessages();
    const media = dataStore.getAllMedia();
    const config = dataStore.getConfig();
    setMediaSession(req, res, req.user);
    res.json({
      status: 'ok',
      liveMessaging: liveMessagingEnabled,
      conversations,
      messages,
      resolutions: await getResolutionActivity(),
      media,
      expiredDocuments: await listExpiredDocuments(),
      config: req.user.permissions.includes('config') ? config : departmentConfig(config),
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'Bootstrap failed: ' + err.message });
  }
});

app.get('/api/conversations', requireAuth, (req, res) => {
  res.json(dataStore.getAllConversations());
});

app.post('/api/conversations', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const conv = await dataStore.writeClinical(() => dataStore.createConversation(body));
  broadcastEvent('conversation_created', conv);
  res.status(201).json({ success: true, conversation: conv });
});

app.patch('/api/conversations/touch', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const conv = await dataStore.writeClinical(() => dataStore.touchConversation(body));
  broadcastEvent('conversation_updated', conv);
  res.json({ success: true, conversation: conv });
});

app.patch('/api/conversations/staff-reply', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const conv = await dataStore.writeClinical(() => dataStore.staffReplyConversation(body));
  if (!conv) return res.status(404).json({ error: 'Conversation not found for ' + body.phone });
  broadcastEvent('conversation_updated', conv);
  res.json({ success: true, conversation: conv });
});

const caseUpdatePermissions = new Map([
  ['priority', 'manage_cases'],
  ['assignedTo', 'manage_cases'],
  ['status', 'resolve'],
  ['unreadCount', 'resolve'],
  ['notes', 'notes']
]);

app.patch('/api/conversations/:phone', requireAuth, async (req, res) => {
  const phone = req.params.phone;
  const updates = req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return res.status(400).json({ error: 'Conversation updates must be an object.' });
  }
  const { permissions } = req.user;
  if (!permissions.includes('config') && Object.keys(updates).some(
    field => !permissions.includes(caseUpdatePermissions.get(field))
  )) {
    return res.status(403).json({ error: 'You do not have permission to change these case fields.', code: 'FORBIDDEN' });
  }
  let resolution;
  const conv = await dataStore.writeClinical(() => {
    const previousStatus = dataStore.lookupConversation(phone).conversation?.status;
    const conversation = dataStore.updateConversation(phone, updates);
    if (String(previousStatus).includes('Resolved') || !String(conversation?.status).includes('Resolved')) return conversation;

    const { phone: patientPhone, name, lastUpdated } = conversation;
    const { id: staffUserId, employeeId: staffEmployeeId, name: staffName } = req.user;
    const details = { phone: patientPhone, name, staffUserId, staffEmployeeId, staffName };
    const id = crypto.randomUUID();
    resolution = { ...details, id, timestamp: lastUpdated };
    dataStore.persistClinical(tx => tx.run(`INSERT INTO audit_traces (trace_id, pipeline, title, status, metadata, created_at)
      VALUES (?, 'conversation_resolved', 'Conversation resolved', 'SUCCESS', ?, ?)`,
    [id, JSON.stringify(details), lastUpdated]));
    return conversation;
  });
  if (!conv) return res.status(404).json({ error: 'Conversation not found' });
  broadcastEvent('conversation_updated', conv);
  if (resolution) broadcastEvent('conversation_resolved', resolution);
  res.json({ success: true, conversation: conv, resolution });
});

const replyAttachmentBody = express.raw({
  type: 'multipart/form-data',
  limit: maxReplyMediaBytes + 64 * 1024,
  inflate: false
});

function readReplyAttachmentBody(req, res, next) {
  replyAttachmentBody(req, res, error => {
    if (error) {
      const status = error.status || 400;
      const message = status === 413 ? 'Attachments must be 16 MB or smaller.' : 'The attachment upload could not be read.';
      return res.status(status).json({ success: false, error: message });
    }
    next();
  });
}

async function parseReplyAttachment(form) {
  const files = form.getAll('file');
  const file = files[0];
  if (files.length !== 1 || typeof file === 'string' || !file.size) {
    return { error: 'Attach one non-empty photo, PDF, DOCX, audio, or video file.' };
  }

  const originalName = file.name.replace(/[\/\\\x00-\x1f\x7f]/g, '_');
  const format = getReplyMediaFormat(originalName);
  if (!format) return { error: 'Choose JPG, PNG, PDF, DOCX, MP3, M4A, AAC, AMR, OGG (Opus), MP4, or 3GP.' };

  const { extension, mimeType: type, mediaType: category, maxBytes } = format;
  const isAudioVideo = category === 'audio' || category === 'video';
  if (file.size > maxBytes) {
    const error = isAudioVideo ? 'Audio and video files must be 16 MB or smaller.'
      : extension === '.docx' ? 'DOCX files must be 10 MB or smaller.'
      : extension === '.pdf' ? 'PDFs must be 10 MB or smaller.' : 'Photos must be 5 MB or smaller.';
    return { error, status: 413 };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const signature = {
    'image/jpeg': Buffer.from('ffd8ff', 'hex'),
    'image/png': Buffer.from('89504e470d0a1a0a', 'hex'),
    'application/pdf': Buffer.from('%PDF-')
  }[type];
  let matchesFormat;
  if (extension === '.docx') matchesFormat = matchesDocxPackage(buffer);
  else if (isAudioVideo) matchesFormat = matchesReplyAudioVideoFormat(extension, buffer);
  else matchesFormat = buffer.subarray(0, signature.length).equals(signature);
  if (!matchesFormat) return { error: 'The file contents do not match a supported format for this extension.' };

  const stem = Array.from(path.basename(originalName, path.extname(originalName)).trim()).slice(0, 48).join('');
  return { buffer, type, filename: attachmentName(originalName), legacyName: (stem || 'attachment') + extension, category };
}

function matchesDocxPackage(buffer) {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) return false;

  // Read the ZIP directory without extracting entries. A ZIP header alone does not identify Word files.
  const searchStart = Math.max(0, buffer.length - 22 - 0xffff);
  for (let end = buffer.length - 22; end >= searchStart; end--) {
    if (buffer.readUInt32LE(end) !== 0x06054b50 || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) continue;
    if (buffer.readUInt32LE(end + 4) !== 0) return false;
    const entryCount = buffer.readUInt16LE(end + 10);
    if (buffer.readUInt16LE(end + 8) !== entryCount) return false;
    let cursor = buffer.readUInt32LE(end + 16);
    if (cursor + buffer.readUInt32LE(end + 12) !== end) return false;
    const required = new Set(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    for (let index = 0; index < entryCount; index++) {
      if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) return false;
      const nameStart = cursor + 46;
      const nameEnd = nameStart + buffer.readUInt16LE(cursor + 28);
      const next = nameEnd + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
      if (next > end) return false;
      required.delete(buffer.toString('utf8', nameStart, nameEnd));
      cursor = next;
    }
    return cursor === end && required.size === 0;
  }
  return false;
}

function matchesReplyAudioVideoFormat(extension, buffer) {
  const header = (start, end) => buffer.toString('ascii', start, end);
  switch (extension) {
    case '.m4a':
    case '.mp4':
    case '.3gp':
      return header(4, 8) === 'ftyp';
    case '.mp3':
      return header(0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    case '.aac':
      return header(0, 4) === 'ADIF' || (buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0);
    case '.amr':
      return header(0, 6) === '#!AMR\n';
    case '.ogg': {
      // The first Ogg page contains the Opus identification header.
      const packetOffset = 27 + buffer[26];
      return header(0, 4) === 'OggS' && header(packetOffset, packetOffset + 8) === 'OpusHead'
        && buffer[packetOffset + 9] === 1;
    }
    default:
      return false;
  }
}

app.post('/api/conversations/reply', requireAuth, requirePermission('reply'), readReplyAttachmentBody, async (req, res) => {
  let { phone, text, mediaType, mediaFilename } = req.body || {};
  let attachment;
  if (req.is('multipart/form-data')) {
    let form;
    try {
      form = await new Response(req.body, { headers: { 'Content-Type': req.get('content-type') } }).formData();
    } catch {
      return res.status(400).json({ success: false, error: 'The attachment upload could not be read.' });
    }
    phone = form.get('phone');
    text = form.get('text') ?? '';
    if (typeof phone !== 'string' || !/^\+?[1-9]\d{9,14}$/.test(phone) || typeof text !== 'string') {
      return res.status(400).json({ success: false, error: 'A valid phone number and caption are required.' });
    }
    if (text.trim().length > maxReplyCaptionLength) {
      return res.status(400).json({ success: false, error: 'The caption can contain up to 1,024 characters.' });
    }
    attachment = await parseReplyAttachment(form);
    if (attachment.error) {
      return res.status(attachment.status || 400).json({ success: false, error: attachment.error });
    }
    if (attachment.category === 'audio' && text.trim()) {
      return res.status(400).json({ success: false, error: 'Send audio and text as separate messages.' });
    }
  } else if (!phone || typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({ error: 'Phone and text are required' });
  }

  text = text.trim();
  const operationKey = req.get('Idempotency-Key') || crypto.randomUUID();
  if (!/^[0-9a-zA-Z_-]{16,80}$/.test(operationKey)) {
    return res.status(400).json({ success: false, error: 'Invalid reply operation ID.' });
  }
  if (runningReplies >= 4) {
    return res.set('Retry-After', '2').status(503).json({ success: false, error: 'The bridge is busy. Try this reply again.' });
  }
  runningReplies++;
  try {
    return await prepareDashboardReply(req, res, { phone, text, mediaType, mediaFilename, attachment, operationKey });
  } finally {
    runningReplies--;
  }
});

async function prepareDashboardReply(req, res, { phone, text, mediaType, mediaFilename, attachment, operationKey }) {
  const operator = req.user.id;
  const draft = { phone, text, mediaType, filename: attachment?.filename ?? mediaFilename };
  // Compare existing operations with the pre-release filename fingerprint as well.
  const legacyDraft = attachment && {
    ...draft, filename: 'outbound_' + stableArchiveKey(operator + ':' + operationKey) + '_' + attachment.legacyName
  };
  const previous = await reserveReply(operator, operationKey, draft, attachment?.buffer, legacyDraft);
  if (previous.state !== 'reserved') {
    if (previous.state === 'conflict') {
      return res.status(409).json({ success: false, error: 'This operation ID belongs to a different reply.' });
    }
    if (previous.state === 'sent') {
      const message = await dataStore.getMessage(previous.local_message_id);
      if (!message) return res.status(409).json({ success: false, error: 'This reply was sent and removed from local history.' });
      return res.status(201).json({
        success: true, message, conversation: dataStore.lookupConversation(phone).conversation,
        whatsapp: { success: true, messageId: previous.provider_id }
      });
    }
    if (previous.state === 'rejected') {
      return res.status(502).json({ success: false, retryable: true, error: 'WhatsApp rejected this reply. You can try sending it again.' });
    }
    return res.status(409).json({ success: false, error: 'The reply is in progress or its outcome is unknown. Check WhatsApp before trying again.' });
  }

  try {
    return await sendReservedReply(req, res, { phone, text, mediaType, mediaFilename, attachment, operationKey });
  } catch (error) {
    console.warn('Dashboard reply outcome unavailable', { code: error.code || 'REPLY_ERROR' });
    await recordReplyResult(operator, operationKey, 'uncertain').catch(() => {});
    return res.status(409).json({ success: false, error: 'Could not confirm the reply. Check WhatsApp before trying again.' });
  }
}

async function sendReservedReply(req, res, { phone, text, mediaType, mediaFilename, attachment, operationKey }) {
  const operator = req.user.id;
  const handledBy = req.user.name || 'Hospital Staff';
  let waResult;
  let mediaRecord;
  const mediaOperation = 'out:' + operator + ':' + operationKey;
  let archivePath;
  if (attachment) {
    mediaType = attachment.category;
    try {
      const archived = await archiveBuffer(mediaOperation, attachment.filename, attachment.buffer);
      archivePath = archived.filePath;
      mediaFilename = archived.filename;
    } catch (error) {
      console.error('Unable to archive dashboard attachment:', error.code);
      await recordReplyResult(operator, operationKey, 'rejected');
      return res.status(500).json({ success: false, retryable: true, error: 'The attachment could not be saved.' });
    }

    waResult = await whatsappService.sendMediaAttachment({
      to: phone,
      buffer: attachment.buffer,
      mimeType: attachment.type,
      filename: mediaFilename,
      caption: text,
      skipContentDedupe: true,
      allowLinkFallback: false
    });

    mediaRecord = {
      phone,
      name: handledBy,
      mediaType,
      filename: mediaFilename,
      mimeType: attachment.type,
      caption: text,
      sizeEst: `${Math.ceil(attachment.buffer.length / 1024)} KB`
    };
  } else {
    waResult = await whatsappService.sendMessage({
      to: phone,
      text,
      mediaType: mediaType || 'text',
      filename: mediaFilename,
      skipContentDedupe: true
    });

  }
  if (!waResult.success || !waResult.messageId || (liveMessagingEnabled && waResult.simulated) || waResult.suppressedDuplicate) {
    const uncertain = Boolean(waResult.uncertain);
    await recordReplyResult(operator, operationKey, uncertain ? 'uncertain' : 'rejected');
    if (archivePath && !uncertain) await discardAttachment(mediaOperation, archivePath).catch(() => {});
    return res.status(uncertain ? 409 : 502).json({
      success: false, retryable: !uncertain, error: waResult.error || 'WhatsApp could not send this reply.'
    });
  }

  const { msg, media } = await dataStore.writeClinical(() => {
    const media = mediaRecord ? dataStore.logOutboundMedia(mediaRecord) : null;
    const message = dataStore.logOutboundMessage({
      phone,
      text,
      handledBy,
      staffUserId: req.user.id,
      staffEmployeeId: req.user.employeeId,
      mediaType: mediaType || 'text',
      mediaFilename: mediaFilename || '',
      deliveryStatus: waResult.simulated ? 'simulated' : 'sent'
    });
    dataStore.persistClinical(tx => recordReplyResult(operator, operationKey, 'sent',
      { providerId: waResult.messageId, messageId: message.id }, tx));

    return { msg: message, media };
  });
  if (media) broadcastEvent('media_outbound', media);

  const { conversation } = dataStore.lookupConversation(phone);
  broadcastEvent('outbound_message', { phone, message: msg, conversation });

  res.status(201).json({ success: true, message: msg, conversation, whatsapp: waResult });
}

app.get('/api/messages', requireAuth, (req, res) => {
  const phone = req.query.phone;
  res.json(dataStore.getAllMessages(phone));
});

app.post('/api/messages/inbound', requireAuth, requirePermission('simulator'), async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const msg = await dataStore.writeClinical(() => dataStore.logInboundMessage(body));
  const convLookup = dataStore.lookupConversation(body.phone);
  broadcastEvent('inbound_message', {
    phone: body.phone,
    message: msg,
    conversation: convLookup.conversation
  });

  // Also dispatch email to Outlook (fire-and-forget, don't block response)
  mailDispatcher.dispatchToOutlook({
    phone: body.phone,
    name: body.name || body.pushName,
    message: body.messageText || body.message || body.text || '',
    hasAttachment: !!body.mediaType && body.mediaType !== 'text',
    attachmentFileName: body.mediaFilename || body.filename || ''
  }).catch(e => console.warn('Email dispatch for simulated message failed (non-fatal):', e.message));

  res.status(201).json({ success: true, message: msg });
});


app.post('/api/messages/outbound', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const msg = await dataStore.writeClinical(() => dataStore.logOutboundMessage({
    ...body, handledBy: req.user.name, staffUserId: req.user.id, staffEmployeeId: req.user.employeeId
  }));
  const convLookup = dataStore.lookupConversation(body.phone);
  broadcastEvent('outbound_message', {
    phone: body.phone,
    message: msg,
    conversation: convLookup.conversation
  });
  res.status(201).json({ success: true, message: msg });
});

app.get('/api/media', requireAuth, (req, res) => {
  res.json(dataStore.getAllMedia());
});

const INLINE_MEDIA_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.3gp': 'video/3gpp',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.amr': 'audio/amr',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac'
};

app.get('/api/media/view/:filename', requireMediaAccess, (req, res) => {
  const { filename } = req.params;
  const filePath = path.join(MEDIA_DIR, filename);
  const ext = path.extname(filename).toLowerCase();

  if (fs.statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
    const contentType = INLINE_MEDIA_TYPES[ext];
    if (!contentType) return res.download(filePath, filename);
    res.type(contentType);
    return res.sendFile(filePath);
  }

  if (liveMessagingEnabled) return res.status(404).json({ error: 'Media file not found' });

  // Fallback visual for simulated or missing files
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    res.setHeader('Content-Type', 'image/svg+xml');
    return res.send(`
      <svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">
        <rect width="600" height="400" fill="#0f172a"/>
        <circle cx="300" cy="170" r="60" fill="#0d9488" opacity="0.2"/>
        <path d="M 270 170 L 290 170 L 295 150 L 305 190 L 310 170 L 330 170" stroke="#14b8a6" stroke-width="4" fill="none" stroke-linecap="round"/>
        <text x="300" y="260" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="18" font-weight="bold">Medical Diagnostic Image</text>
        <text x="300" y="290" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="13">Preview attachment</text>
        <rect x="200" y="325" width="200" height="30" rx="6" fill="#1e293b"/>
        <text x="300" y="345" text-anchor="middle" fill="#0d9488" font-family="sans-serif" font-size="12" font-weight="600">Deenanath Mangeshkar Hospital</text>
      </svg>
    `);
  }

  if (ext === '.pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    const emptyPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<<>>>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000010 00000 n\n0000000060 00000 n\n0000000099 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n180\n%%EOF'
    );
    return res.send(emptyPdf);
  }

  return res.status(404).json({ error: 'Media file not found' });
});

app.get('/api/media/download/:filename', requireMediaAccess, (req, res) => {
  const { filename } = req.params;
  const filePath = path.join(MEDIA_DIR, filename);

  if (!fs.statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
    return res.status(404).json({ error: 'Media file not found' });
  }
  return res.download(filePath, filename);
});

app.get('/api/media/print-source/:filename', requireMediaAccess, async (req, res) => {
  const { filename } = req.params;
  const received = dataStore.getAllMedia().some(item => item.filename === filename && item.direction.includes('Inbound'))
    || dataStore.getAllMessages().some(item => item.mediaFilename === filename && item.direction.includes('Inbound'));
  if (!received) return res.status(404).json({ error: 'Received attachment not found.' });
  const file = path.join(MEDIA_DIR, filename);
  const info = await fs.promises.stat(file).catch(() => null);
  if (!info?.isFile()) return res.status(404).json({ error: 'Media file not found.' });
  const ext = path.extname(filename).toLowerCase();
  const kind = attachmentPrintKind(filename);
  if (kind === 'pdf' || kind === 'image') {
    return res.type(INLINE_MEDIA_TYPES[ext]).sendFile(file);
  }
  if (kind === 'text') {
    if (info.size > 5 * 1024 * 1024) return res.status(413).json({ error: 'This text document is too large to print here.' });
    return res.type('text/plain').sendFile(file);
  }
  if (kind !== 'office') return res.status(415).json({ error: 'This format cannot be printed from the dashboard.' });
  if (info.size > 25 * 1024 * 1024) return res.status(413).json({ error: 'This document is too large to convert here.' });
  const problem = await convertDocumentToPdf(file, ext, output => new Promise((resolve, reject) => {
    if (res.destroyed) return resolve();
    res.type('application/pdf').sendFile(output, error => error ? reject(error) : resolve());
  }));
  if (problem && !res.headersSent && !res.destroyed) return res.status(problem.status).json({ error: problem.error });
});

app.post('/api/media/inbound', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const item = await dataStore.writeClinical(() => dataStore.logInboundMedia(body));
  broadcastEvent('media_inbound', item);
  res.status(201).json({ success: true, media: item });
});

app.post('/api/media/outbound', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body;
  if (!body.phone) return res.status(400).json({ error: 'Phone is required' });
  const item = await dataStore.writeClinical(() => dataStore.logOutboundMedia(body));
  broadcastEvent('media_outbound', item);
  res.status(201).json({ success: true, media: item });
});

app.get('/api/config', requireAuth, (req, res) => {
  const config = dataStore.getConfig();
  res.json(req.user.permissions.includes('config') ? config : departmentConfig(config));
});

app.put('/api/config', requireAuth, requireAdmin, (req, res) => {
  const updated = dataStore.updateConfig(req.body);
  broadcastEvent('config_updated', updated);
  res.json({ success: true, config: updated });
});

// ─── INTEGRATIONS SETTINGS & LIVE CONNECTION TESTERS ─────────────────────────

app.get('/api/config/integrations', requireAuth, requireAdmin, (req, res) => {
  res.json(dataStore.getIntegrations(false));
});

app.put('/api/config/integrations', requireAuth, requireAdmin, (req, res) => {
  const updated = dataStore.updateIntegrations(req.body);
  broadcastEvent('integrations_updated', updated);
  res.json({ success: true, integrations: updated });
});

app.post('/api/integrations/whatsapp/test', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  const customCreds = req.body && Object.keys(req.body).length > 0 ? req.body : null;
  const result = await whatsappService.testConnection(customCreds);
  res.json(result);
});

app.get('/api/integrations/whatsapp/webhook-status', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  const result = await whatsappService.getWebhookSubscriptionStatus();
  res.json(result);
});


app.post('/api/integrations/outlook/test', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  const customCreds = req.body && Object.keys(req.body).length > 0 ? req.body : null;
  const result = await outlookService.testConnection(customCreds);
  res.json(result);
});

// ─── INTERACTIVE OAUTH2 AUTHORIZATION CODE LOGIN (PKCE) ─────────────────────

/**
 * Initiates interactive browser-based Microsoft login
 */
app.get('/api/integrations/outlook/login', requireAuth, requireAdmin, requireLiveMessaging, (req, res) => {
  try {
    const host = req.get('x-forwarded-host') || req.get('host') || 'dmhwhatsapp.duckdns.org';
    const forwardedProto = req.get('x-forwarded-proto');
    const isHttps = req.secure || forwardedProto === 'https' || host.includes('duckdns.org');
    const proto = isHttps ? 'https' : (forwardedProto || req.protocol || 'http');
    const redirectUri = req.query.redirect_uri || `${proto}://${host}/api/integrations/outlook/callback`;

    const { authUrl, state } = outlookService.getAuthorizationUrl(redirectUri);

    if (req.query.json === 'true') {
      return res.json({ success: true, authUrl, redirectUri, state });
    }

    res.redirect(authUrl);
  } catch (err) {
    console.error('Failed to generate OAuth URL:', err);
    res.status(500).send(`Authentication init error: ${err.message}`);
  }
});

/**
 * OAuth2 redirect callback from Microsoft
 */
app.get('/api/integrations/outlook/callback', requireLiveMessaging, async (req, res) => {
  const { code, state, error, error_description } = req.query;

  if (error) {
    console.error('Microsoft OAuth error returned:', error, error_description);
    return res.status(400).send(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>DMH - Microsoft Login Error</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: white; padding: 2.5rem; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); max-width: 500px; text-align: center; }
            .error-badge { background: #fee2e2; color: #dc2626; padding: 6px 12px; border-radius: 6px; font-weight: 600; font-size: 0.85rem; display: inline-block; margin-bottom: 1rem; }
            a { background: #0078D4; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; font-weight: 600; display: inline-block; margin-top: 1.5rem; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="error-badge">Authentication Error</div>
            <h2 style="margin: 0 0 0.5rem; color: #1e293b;">Sign-in Failed</h2>
            <p style="color: #64748b; font-size: 0.9rem; line-height: 1.5;">${error_description || error}</p>
            <a href="/">← Return to DMH Command Center</a>
          </div>
        </body>
      </html>
    `);
  }

  if (!code) {
    return res.status(400).send('Authorization code is missing from Microsoft callback.');
  }

  try {
    const host = req.get('x-forwarded-host') || req.get('host') || 'dmhwhatsapp.duckdns.org';
    const forwardedProto = req.get('x-forwarded-proto');
    const isHttps = req.secure || forwardedProto === 'https' || host.includes('duckdns.org');
    const proto = isHttps ? 'https' : (forwardedProto || req.protocol || 'http');
    const fallbackRedirectUri = `${proto}://${host}/api/integrations/outlook/callback`;

    await outlookService.handleAuthorizationCallback(code, state, fallbackRedirectUri);

    // Auto-create/verify webhook subscription
    try {
      const webhookUrl = `${proto}://${host}/api/webhooks/outlook`;
      await outlookService.createGraphSubscription(webhookUrl);
    } catch (subErr) {
      console.warn('Auto-subscription after OAuth note:', subErr.message);
    }

    res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>DMH - Microsoft Account Linked</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f0fdf4; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: white; padding: 2.5rem; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); max-width: 520px; text-align: center; border: 1px solid #bbf7d0; }
            .badge { background: #dcfce7; color: #16a34a; padding: 6px 14px; border-radius: 6px; font-weight: 700; font-size: 0.9rem; display: inline-block; margin-bottom: 1rem; }
            a { background: #16a34a; color: white; padding: 10px 24px; border-radius: 6px; text-decoration: none; font-weight: 600; display: inline-block; margin-top: 1.5rem; }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="badge">✅ Microsoft Account Connected</div>
            <h2 style="margin: 0 0 0.5rem; color: #14532d;">Authorization Successful!</h2>
            <p style="color: #475569; font-size: 0.92rem; line-height: 1.6;">
              The Outlook account you signed in with has been authorized for the bridge.
            </p>
            <p style="color: #64748b; font-size: 0.82rem;">Redirecting back to Command Center in 2 seconds...</p>
            <a href="/">Open Command Center Now</a>
            <script>
              setTimeout(function() {
                window.location.href = '/';
              }, 2000);
            </script>
          </div>
        </body>
      </html>
    `);
  } catch (err) {
    console.error('OAuth token exchange error in callback:', err);
    const isMissingSecret = err.message && err.message.includes('AADSTS70002:');
    const isSecretId = err.message && err.message.includes('AADSTS7000215');

    let solutionHtml = '';
    if (isMissingSecret) {
      solutionHtml = `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:1rem;margin-top:1rem;text-align:left;font-size:0.85rem;color:#1e40af;line-height:1.5;">
          <strong>💡 Why this happened:</strong> Your Azure App Registration redirect URI is registered as a <strong>Web</strong> platform, which requires a Client Secret.<br><br>
          <strong>Fast Fix:</strong><br>
          1. Go to <strong>Azure Portal</strong> → <strong>App Registrations</strong> → <strong>dmh WhatsApp Outlook</strong>.<br>
          2. Open <strong>Certificates & secrets</strong> → Click <strong>+ New client secret</strong> → Click <strong>Add</strong>.<br>
          3. Copy the string in the <strong>Value</strong> column (not Secret ID!).<br>
          4. In the DMH dashboard, paste it into <strong>Azure Client Secret Value</strong> and click <strong>Save Outlook Config</strong>, then click <strong>Sign In with Microsoft</strong> again.
        </div>
      `;
    } else if (isSecretId) {
      solutionHtml = `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:1rem;margin-top:1rem;text-align:left;font-size:0.85rem;color:#1e40af;line-height:1.5;">
          <strong>💡 Solution:</strong> You copied the <strong>Secret ID</strong> (UUID) from Azure instead of the Secret <strong>Value</strong>.<br><br>
          Go to <strong>Azure Portal</strong> → <strong>Certificates & secrets</strong> → copy the <strong>Value</strong> column and save it in Settings → Integrations.
        </div>
      `;
    }

    res.status(500).send(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Token Exchange Failed</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; padding: 2rem; display: flex; align-items: center; justify-content: center; min-height: 80vh; margin: 0; }
            .box { max-width: 540px; margin: 0 auto; padding: 2rem; border: 1px solid #fecaca; border-radius: 12px; background: #fff; box-shadow: 0 4px 12px rgba(0,0,0,0.05); text-align: center; }
            .badge { background: #fee2e2; color: #dc2626; padding: 4px 12px; border-radius: 6px; font-weight: 700; font-size: 0.82rem; display: inline-block; margin-bottom: 0.75rem; }
            a { display: inline-block; margin-top: 1.5rem; background: #0078D4; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; font-weight: 600; font-size: 0.88rem; }
          </style>
        </head>
        <body>
          <div class="box">
            <div class="badge">Azure Token Exchange Failed</div>
            <h2 style="margin:0 0 0.5rem;color:#1e293b;">Microsoft Authentication Error</h2>
            <p style="color:#64748b;font-size:0.85rem;word-break:break-word;">${err.message}</p>
            ${solutionHtml}
            <a href="/">← Return to DMH Dashboard</a>
          </div>
        </body>
      </html>
    `);
  }
});

// ─── OUTLOOK DEVICE CODE FLOW AUTH ─────────────────────────────────────────

/**
 * Initiate Device Code Flow — returns user_code + verification_uri
 */
app.post('/api/integrations/outlook/device-auth/start', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  try {
    const result = await outlookService.startDeviceCodeAuth();
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('Device Code Auth start error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Poll Device Code Auth — check if user has completed login
 */
app.post('/api/integrations/outlook/device-auth/poll', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  const { deviceCode } = req.body;
  if (!deviceCode) {
    return res.status(400).json({ success: false, error: 'deviceCode is required' });
  }
  try {
    const result = await outlookService.pollDeviceCodeAuth(deviceCode);
    res.json({ success: result.status === 'success', ...result });
  } catch (err) {
    console.error('Device Code Auth poll error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Create Microsoft Graph webhook subscription
 */
app.post('/api/integrations/outlook/create-subscription', requireAuth, requireAdmin, requireLiveMessaging, async (req, res) => {
  try {
    // Determine the public webhook URL (Direct Let's Encrypt HTTPS on Port 443)
    let webhookUrl = req.body?.webhookUrl || process.env.PUBLIC_HTTPS_URL 
      ? `${process.env.PUBLIC_HTTPS_URL}/api/webhooks/outlook`
      : 'https://dmhwhatsapp.duckdns.org/api/webhooks/outlook';

    const result = await outlookService.createGraphSubscription(webhookUrl);
    res.json(result);
  } catch (err) {
    console.error('Create subscription error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Get Outlook connection status
 */
app.get('/api/integrations/outlook/status', requireAuth, requireAdmin, (req, res) => {
  const creds = outlookService.getCredentials();
  const subStatus = subscriptionService.getStatus();
  res.json({
    connected: outlookService.isConnected(),
    mailbox: creds.mailboxEmail,
    clientId: creds.clientId ? `${creds.clientId.substring(0, 8)}...` : 'Not configured',
    tenantId: creds.tenantId,
    hasRefreshToken: !!creds.refreshToken,
    hasClientSecret: !!creds.clientSecret,
    subscription: subStatus
  });
});

app.get('/api/backup/export', requireAuth, requireAdmin, (req, res) => {
  const currentData = dataStore.data;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="dmh_backup_${Date.now()}.json"`);
  res.send(JSON.stringify(currentData, null, 2));
});

app.post('/api/data/clear', requireAuth, requirePermission('simulator'), async (req, res) => {
  const result = await dataStore.clearAllData();
  broadcastEvent('data_cleared', {});
  res.json({ success: true, message: 'Patient conversations, message history, and media records cleared.' });
});

// ─── ENTERPRISE DATABASE API & DBA TOOLS ─────────────────────────────────────

app.get('/api/database/status', requireAuth, requireAdmin, async (req, res) => {
  try {
    const stats = await db.getStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve database stats: ' + err.message });
  }
});

app.get('/api/database/integrity-check', requireAuth, requireAdmin, async (req, res) => {
  try {
    const check = await db.integrityCheck();
    res.json(check);
  } catch (err) {
    res.status(500).json({ error: 'Integrity check failed: ' + err.message });
  }
});

app.get('/api/database/export-sqlite', requireAuth, requireAdmin, limitDatabaseExports, async (req, res) => {
  if (!fs.existsSync(DB_PATH)) {
    return res.status(404).json({ error: 'Database file not found on disk' });
  }
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dmh-snapshot-'));
  const snapshot = path.join(directory, 'hospital.sqlite');
  try {
    await db.exportSnapshot(snapshot);
    if (res.destroyed) return;
    res.setHeader('Cache-Control', 'private, no-store');
    await new Promise((resolve, reject) => {
      res.download(snapshot, `dmh_hospital_${Date.now()}.sqlite`, { headers: { 'Content-Type': 'application/vnd.sqlite3' } },
        error => error ? reject(error) : resolve());
    });
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});

app.get('/api/tunnel/status', requireAuth, requireAdmin, (req, res) => {
  if (!liveMessagingEnabled) return res.json({ liveMessaging: false });
  const tunnelUrl = process.env.PUBLIC_HTTPS_URL || 'https://dmhwhatsapp.duckdns.org';

  res.json({
    liveMessaging: true,
    httpsUrl: tunnelUrl,
    whatsappWebhookUrl: `${tunnelUrl}/api/webhooks/whatsapp`,
    outlookWebhookUrl: `${tunnelUrl}/api/webhooks/outlook`
  });
});

// ─── STATIC SPA FALLBACK (Production Web Hosting) ─────────────────────────────
if (fs.existsSync(DIST_DIR)) {
  // Cache Vite bundled hashed assets forever (1 year immutable)
  app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), {
    maxAge: '1y',
    immutable: true
  }));
  // Serve general static assets
  app.use(express.static(DIST_DIR, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (path.basename(filePath) === 'index.html') res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(path.join(DIST_DIR, 'index.html'));
    }
    next();
  });
}

// Start API Server
await dataStore.ready;
await db.run("UPDATE whatsapp_replies SET state = 'uncertain' WHERE state = 'sending'");
const stopStorageMaintenance = startStorageMaintenance(filenames => broadcastEvent('documents_expired', filenames));
const host = liveMessagingEnabled ? process.env.DMH_LISTEN_HOST : '127.0.0.1';
const server = app.listen(PORT, host, () => {
  console.log(`\n🏥 DMH Patient Communication Command Center Native Engine running on port ${PORT}`);
  console.log(`📡 Real-time SSE stream: http://localhost:${PORT}/api/events`);
  console.log(`🩺 Health check: http://localhost:${PORT}/api/health`);
  console.log('DMH messaging release: signed WhatsApp ingress and one Outlook delivery pipeline');
  console.log(`⚡ Automation Status: http://localhost:${PORT}/api/automation/status`);

  whatsappInbox.start();
  if (liveMessagingEnabled) {
    subscriptionService.startWorker();
    outlookService.startPollingWorker(broadcastEvent);
  } else {
    console.log('Local preview on loopback. Live messaging and subscription workers are disabled.');
  }
});

// Graceful shutdown
const handleShutdown = (signal) => {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  whatsappInbox.stop();
  const storageSweep = stopStorageMaintenance();
  subscriptionService.stopWorker();
  outlookService.stopPollingWorker();
  sseClients.forEach(client => client.res.end());
  server.close(async () => {
    await storageSweep;
    await dataStore.clinicalWrites;
    dataStore.save(true);
    dataStore.createBackup('shutdown');
    console.log('HTTP server closed.');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 5000);
};

process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));
