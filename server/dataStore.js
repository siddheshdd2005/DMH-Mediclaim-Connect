import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from './db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

// Initial seed data mirroring DMH Hospital state
const SEED_DATA = {
  config: {
    slaResponseMinutes: 60,
    autoResolveHours: 24,
    businessHoursStart: 9,
    businessHoursEnd: 20,
    workingDays: 'Mon,Tue,Wed,Thu,Fri,Sat',
    timezone: 'Asia/Kolkata',
    staffRegistry: [],
    excludedNumbers: [
      { phone: '919999999999', reason: 'System Health Check Test' }
    ],
    priorityKeywords: [
      { keyword: 'urgent', priority: '🔴 High' },
      { keyword: 'emergency', priority: '🔴 High' },
      { keyword: 'pain', priority: '🔴 High' },
      { keyword: 'bleeding', priority: '🔴 High' },
      { keyword: 'appointment', priority: '🟡 Medium' },
      { keyword: 'report', priority: '🟡 Medium' },
      { keyword: 'billing', priority: '🟡 Medium' }
    ],
    graphSubscription: {}
  },
  conversations: [],
  messages: [],
  media: []
};

function rowToConversation(r) {
  if (!r) return null;
  let tags = [];
  try { tags = JSON.parse(r.tags || '[]'); } catch (e) {}
  return {
    phone: r.phone,
    name: r.name || 'Unknown Patient',
    status: r.status || '🟡 Pending',
    priority: r.priority || '🟢 Normal',
    assignedTo: r.assigned_to || 'Unassigned',
    firstContact: r.first_contact,
    lastInbound: r.last_inbound,
    lastOutbound: r.last_outbound || '',
    responseTimeMin: Number(r.response_time_min || 0),
    totalMessages: Number(r.total_messages || 0),
    unreadCount: Number(r.unread_count || 0),
    mediaCount: Number(r.media_count || 0),
    outlookThreadId: r.outlook_thread_id || '',
    outlookMessageId: r.outlook_message_id || '',
    tags,
    notes: r.notes || '',
    lastUpdated: r.last_updated || r.last_inbound
  };
}

const localTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true
});
const localDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric'
});

export function getAsianDateTime(dateObj = new Date()) {
  const date = new Date(dateObj);
  const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return { time: localTime.format(validDate).toUpperCase(), date: localDate.format(validDate) };
}

function rowToMessage(r) {
  if (!r) return null;
  let timeStr = r.time;
  let dateStr = r.date;
  if (r.timestamp && (!timeStr || !/(?:AM|PM)/i.test(timeStr))) {
    const asian = getAsianDateTime(new Date(r.timestamp));
    timeStr = asian.time;
    dateStr = asian.date;
  }
  const filename = r.media_filename || '';
  const mediaUrl = filename ? `/api/media/view/${encodeURIComponent(filename)}` : null;
  return {
    id: Number(r.id),
    timestamp: r.timestamp,
    date: dateStr,
    time: timeStr,
    hour: Number(r.hour || 0),
    dayOfWeek: r.day_of_week,
    phone: r.phone,
    name: r.name || '',
    direction: r.direction,
    messageText: r.message_text || '',
    mediaType: r.media_type || 'text',
    mediaFilename: filename,
    mediaUrl,
    handledBy: r.handled_by || 'bridge',
    staffUserId: r.staff_user_id ?? null,
    staffEmployeeId: r.staff_employee_id || null,
    responseTimeMin: r.response_time_min !== null ? Number(r.response_time_min) : null,
    outlookMessageId: r.outlook_message_id || '',
    conversationId: r.conversation_id || '',
    deliveryStatus: r.delivery_status || 'delivered'
  };
}

function rowToMedia(r) {
  if (!r) return null;
  const filename = r.filename || '';
  const mediaUrl = filename ? `/api/media/view/${encodeURIComponent(filename)}` : null;
  return {
    id: Number(r.id),
    timestamp: r.timestamp,
    date: r.date,
    phone: r.phone,
    name: r.name || '',
    direction: r.direction,
    mediaType: r.media_type || 'document',
    filename,
    mediaUrl,
    mimeType: r.mime_type || 'application/octet-stream',
    caption: r.caption || '',
    whatsappMediaId: r.whatsapp_media_id || '',
    outlookMessageId: r.outlook_message_id || '',
    sizeEst: r.size_est || 'Unknown'
  };
}

class DataStore {
  constructor() {
    this.data = null;
    this.clinicalWrites = Promise.resolve();
    this.inboundCommits = [];
    this.conversationsByPhone = new Map();
    this.conversationsBySuffix = new Map();
    this.lastRecordId = 0;
    this.ready = this.init();
  }

  async init() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const backupDir = path.join(DATA_DIR, 'backups');
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    // Load initial config from store.json or SEED_DATA
    if (!fs.existsSync(STORE_PATH)) {
      fs.writeFileSync(STORE_PATH, JSON.stringify(SEED_DATA, null, 2), 'utf8');
      this.data = JSON.parse(JSON.stringify(SEED_DATA));
    } else {
      try {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        this.data = JSON.parse(raw);
      } catch (e) {
        console.error('Error reading store.json, resetting to seed data:', e);
        this.data = JSON.parse(JSON.stringify(SEED_DATA));
        fs.writeFileSync(STORE_PATH, JSON.stringify(this.data, null, 2), 'utf8');
      }
    }

    if (!Array.isArray(this.data.conversations)) this.data.conversations = [];
    if (!Array.isArray(this.data.messages)) this.data.messages = [];
    if (!Array.isArray(this.data.media)) this.data.media = [];

    // Ensure config has integrations block
    if (!this.data.config.integrations) {
      this.data.config.integrations = {
        whatsapp: {
          phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
          wabaId: process.env.WHATSAPP_WABA_ID || '',
          token: process.env.WHATSAPP_TOKEN || '',
          verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || 'dmh_hospital_secure_token_2026',
          appSecret: process.env.WHATSAPP_APP_SECRET || ''
        },
        outlook: {
          mailboxEmail: process.env.MAILBOX_EMAIL || '',
          clientId: process.env.AZURE_CLIENT_ID || '',
          clientSecret: process.env.AZURE_CLIENT_SECRET || '',
          tenantId: process.env.AZURE_TENANT_ID || '',
          clientState: '',
          renewIntervalHours: '',
          refreshToken: '',
          accessTokenCache: '',
          accessTokenExpiry: ''
        }
      };
      this.save();
    }

    // The Staff Registry now comes from active employee accounts.
    this.data.config.staffRegistry = [];

    await db.ready();
    const sqliteConvs = await db.all('SELECT * FROM conversations ORDER BY last_inbound DESC');
    const sqliteMsgs = await db.all('SELECT * FROM messages ORDER BY timestamp ASC, id ASC');
    const sqliteMedia = await db.all('SELECT * FROM media ORDER BY timestamp DESC, id DESC');

    if (sqliteConvs.length || sqliteMsgs.length || sqliteMedia.length) {
      this.data.conversations = sqliteConvs.map(rowToConversation);
      this.data.messages = sqliteMsgs.map(rowToMessage);
      this.data.media = sqliteMedia.map(rowToMedia);
    } else if (this.data.conversations.length || this.data.messages.length || this.data.media.length) {
      // Import legacy JSON once. Keep the old snapshot intact until the import commits.
      await db.transaction(async tx => {
        for (const c of this.data.conversations) await this.syncConversationToSql(c, tx);
        for (const message of this.data.messages) await this.syncMessageToSql(message, tx);
        for (const item of this.data.media) await this.syncMediaToSql(item, tx);
      });
      this.data.conversations = (await db.all('SELECT * FROM conversations ORDER BY last_inbound DESC')).map(rowToConversation);
      this.data.messages = (await db.all('SELECT * FROM messages ORDER BY timestamp ASC, id ASC')).map(rowToMessage);
      this.data.media = (await db.all('SELECT * FROM media ORDER BY timestamp DESC, id DESC')).map(rowToMedia);
    }

    for (const c of this.data.conversations.slice().reverse()) this.indexConversation(c);
    this.lastRecordId = Math.max(
      (await db.get('SELECT MAX(id) AS id FROM messages')).id || 0,
      (await db.get('SELECT MAX(id) AS id FROM media')).id || 0
    );
    this.createBackup('startup');
    // New JSON files contain small settings only. Clinical rows live in SQLite.
    this.save(true);
  }

  nextRecordId() {
    this.lastRecordId = Math.max(Date.now(), this.lastRecordId + 1);
    return this.lastRecordId;
  }

  indexConversation(conversation) {
    const phone = this.normalizePhone(conversation.phone);
    this.conversationsByPhone.set(phone, conversation);
    if (phone.length >= 10) this.conversationsBySuffix.set(phone.slice(-10), conversation);
  }

  serializeClinical(work) {
    const result = this.clinicalWrites.then(work);
    this.clinicalWrites = result.catch(() => {});
    return result;
  }

  writeClinical(work) {
    return this.serializeClinical(async () => {
      const operations = [];
      this.clinicalOperations = operations;
      let result;
      try {
        result = work();
      } finally {
        this.clinicalOperations = null;
      }
      try {
        if (operations.length) await db.transaction(async tx => {
          for (const persist of operations) await persist(tx);
        });
      } catch (error) {
        // Restore the dashboard cache after a rare rejected legacy write.
        const [conversations, messages, media] = await Promise.all([
          db.all('SELECT * FROM conversations ORDER BY last_inbound DESC'),
          db.all('SELECT * FROM messages ORDER BY timestamp ASC, id ASC'),
          db.all('SELECT * FROM media ORDER BY timestamp DESC, id DESC')
        ]);
        this.data.conversations = conversations.map(rowToConversation);
        this.data.messages = messages.map(rowToMessage);
        this.data.media = media.map(rowToMedia);
        this.conversationsByPhone.clear();
        this.conversationsBySuffix.clear();
        for (const conversation of this.data.conversations.slice().reverse()) this.indexConversation(conversation);
        throw error;
      }
      return result;
    });
  }

  persistClinical(write) {
    if (this.clinicalOperations) this.clinicalOperations.push(write);
    else write(db).catch(error => console.error('Clinical database write failed', { code: error.code || 'SQL_ERROR' }));
  }

  createBackup(label = 'snapshot') {
    try {
      const backupDir = path.join(DATA_DIR, 'backups');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFile = path.join(backupDir, `store_${label}_${timestamp}.json`);
      fs.writeFileSync(backupFile, JSON.stringify(this.data, null, 2), 'utf8');

      const files = fs.readdirSync(backupDir)
        .filter(f => f.startsWith('store_'))
        .map(f => ({ name: f, path: path.join(backupDir, f), time: fs.statSync(path.join(backupDir, f)).mtime.getTime() }))
        .sort((a, b) => b.time - a.time);

      if (files.length > 15) {
        files.slice(15).forEach(f => {
          try { fs.unlinkSync(f.path); } catch (e) {}
        });
      }
    } catch (e) {
      console.warn('Backup creation failed:', e.message);
    }
  }

  save(immediate = false) {
    if (immediate) {
      if (this._saveDebounce) {
        clearTimeout(this._saveDebounce);
        this._saveDebounce = null;
      }
      try {
        const tmpPath = `${STORE_PATH}.${Date.now()}.${Math.random().toString(36).substring(7)}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify({ config: this.data.config }, null, 2), { mode: 0o600 });
        fs.renameSync(tmpPath, STORE_PATH);
      } catch (e) {
        console.error('Failed to flush store.json immediately:', e);
      }
      return;
    }

    if (this._saveDebounce) return;
    this._saveDebounce = setTimeout(async () => {
      this._saveDebounce = null;
      try {
        const tmpPath = `${STORE_PATH}.${Date.now()}.${Math.random().toString(36).substring(7)}.tmp`;
        await fs.promises.writeFile(tmpPath, JSON.stringify({ config: this.data.config }, null, 2), { mode: 0o600 });
        await fs.promises.rename(tmpPath, STORE_PATH);
      } catch (e) {
        console.error('Failed to persist store.json atomically:', e);
      }
    }, 150);
  }


  normalizePhone(phone) {
    if (!phone) return '';
    let digits = String(phone).replace(/[^\d]/g, '');
    // Standardize 10-digit Indian mobile numbers (prefix 91)
    if (digits.length === 10) {
      digits = '91' + digits;
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = '91' + digits.slice(1);
    }
    return digits;
  }

  isSamePhone(p1, p2) {
    if (!p1 || !p2) return false;
    const n1 = this.normalizePhone(p1);
    const n2 = this.normalizePhone(p2);
    if (n1 === n2) return true;
    if (n1.length >= 10 && n2.length >= 10 && n1.slice(-10) === n2.slice(-10)) {
      return true;
    }
    return false;
  }

  // ─── SQL PERSISTENCE SYNCHRONIZERS ──────────────────────────────────────────

  async syncConversationToSql(c, connection = db) {
    const sql = `
      INSERT INTO conversations (
        phone, name, status, priority, assigned_to, first_contact, last_inbound, last_outbound,
        response_time_min, total_messages, unread_count, media_count, outlook_thread_id,
        outlook_message_id, tags, notes, last_updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(phone) DO UPDATE SET
        name = excluded.name,
        status = excluded.status,
        priority = excluded.priority,
        assigned_to = excluded.assigned_to,
        first_contact = excluded.first_contact,
        last_inbound = excluded.last_inbound,
        last_outbound = excluded.last_outbound,
        response_time_min = excluded.response_time_min,
        total_messages = excluded.total_messages,
        unread_count = excluded.unread_count,
        media_count = excluded.media_count,
        outlook_thread_id = excluded.outlook_thread_id,
        outlook_message_id = excluded.outlook_message_id,
        tags = excluded.tags,
        notes = excluded.notes,
        last_updated = excluded.last_updated;
    `;
    await connection.run(sql, [
      c.phone,
      c.name || 'Unknown Patient',
      c.status || '🟡 Pending',
      c.priority || '🟢 Normal',
      c.assignedTo || 'Unassigned',
      c.firstContact || new Date().toISOString(),
      c.lastInbound || new Date().toISOString(),
      c.lastOutbound || '',
      c.responseTimeMin || 0,
      c.totalMessages || 1,
      c.unreadCount || 0,
      c.mediaCount || 0,
      c.outlookThreadId || '',
      c.outlookMessageId || '',
      JSON.stringify(c.tags || []),
      c.notes || '',
      c.lastUpdated || new Date().toISOString()
    ]);
  }

  async syncMessageToSql(m, connection = db, ensureParent = true) {
    // First ensure the parent conversation exists in SQLite
    if (ensureParent) await connection.run(
      `INSERT OR IGNORE INTO conversations (phone, name, status, priority, first_contact, last_inbound) VALUES (?, ?, ?, ?, ?, ?)`,
      [m.phone, m.name || 'Unknown Patient', '🟡 Pending', '🟢 Normal', m.timestamp, m.timestamp]
    );

    const sql = `
      INSERT INTO messages (
        id, phone, name, direction, timestamp, date, time, hour, day_of_week,
        message_text, media_type, media_filename, handled_by, response_time_min,
        outlook_message_id, conversation_id, delivery_status, staff_user_id, staff_employee_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        delivery_status = excluded.delivery_status;
    `;
    await connection.run(sql, [
      m.id,
      m.phone,
      m.name || '',
      m.direction || '📥 Inbound',
      m.timestamp,
      m.date,
      m.time,
      m.hour || 0,
      m.dayOfWeek || '',
      m.messageText || '',
      m.mediaType || 'text',
      m.mediaFilename || '',
      m.handledBy || 'bridge',
      m.responseTimeMin !== null ? m.responseTimeMin : null,
      m.outlookMessageId || '',
      m.conversationId || '',
      m.deliveryStatus || 'delivered',
      m.staffUserId ?? null,
      m.staffEmployeeId || null
    ]);
  }

  async syncMediaToSql(it, connection = db, ensureParent = true) {
    if (ensureParent) await connection.run(
      `INSERT OR IGNORE INTO conversations (phone, name, status, priority, first_contact, last_inbound) VALUES (?, ?, ?, ?, ?, ?)`,
      [it.phone, it.name || 'Unknown Patient', '🟡 Pending', '🟢 Normal', it.timestamp, it.timestamp]
    );

    const sql = `
      INSERT INTO media (
        id, phone, name, direction, timestamp, date, media_type,
        filename, mime_type, caption, whatsapp_media_id, outlook_message_id, size_est
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING;
    `;
    await connection.run(sql, [
      it.id,
      it.phone,
      it.name || '',
      it.direction || '📥 Inbound',
      it.timestamp,
      it.date,
      it.mediaType || 'document',
      it.filename || 'attachment',
      it.mimeType || 'application/octet-stream',
      it.caption || '',
      it.whatsappMediaId || '',
      it.outlookMessageId || '',
      it.sizeEst || 'Unknown'
    ]);
  }

  // ─── CONVERSATIONS ──────────────────────────────────────────────────────────

  getAllConversations() {
    return this.data.conversations;
  }

  lookupConversation(phone) {
    const cleanPhone = this.normalizePhone(phone);
    const conversation = this.conversationsByPhone.get(cleanPhone)
      || (cleanPhone.length >= 10 && this.conversationsBySuffix.get(cleanPhone.slice(-10)));
    return {
      exists: !!conversation,
      conversation: conversation || null
    };
  }

  createConversation(data) {
    const cleanPhone = this.normalizePhone(data.phone);
    const existing = this.lookupConversation(cleanPhone).conversation;
    const existingIndex = existing ? this.data.conversations.indexOf(existing) : -1;
    const newConv = this.buildConversation({ ...data, phone: cleanPhone });

    let resultConv;
    if (existingIndex >= 0) {
      // Keep references held by the in-memory lookup index.
      Object.assign(existing, newConv, {
        phone: existing.phone,
        totalMessages: (existing.totalMessages || 0) + 1,
        unreadCount: (existing.unreadCount || 0) + 1
      });
      resultConv = existing;
    } else {
      this.data.conversations.unshift(newConv);
      this.indexConversation(newConv);
      resultConv = newConv;
    }

    this.persistClinical(tx => this.syncConversationToSql(resultConv, tx));
    return resultConv;
  }

  buildConversation(data) {
    const now = new Date().toISOString();
    return {
      phone: data.phone,
      name: data.name || 'Unknown Patient',
      status: data.status || '🟡 Pending',
      priority: data.priority || '🟢 Normal',
      assignedTo: data.assignedTo || 'Unassigned',
      firstContact: data.firstContact || now,
      lastInbound: data.lastInbound || now,
      lastOutbound: data.lastOutbound || '',
      responseTimeMin: data.responseTimeMin || 0,
      totalMessages: Number(data.totalMessages || 1),
      unreadCount: Number(data.unreadCount || 1),
      mediaCount: Number(data.mediaCount || 0),
      outlookThreadId: data.outlookThreadId || '',
      outlookMessageId: data.outlookMessageId || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      notes: data.notes || '',
      lastUpdated: now
    };
  }

  touchConversation(data) {
    const cleanPhone = this.normalizePhone(data.phone);
    let conv = this.lookupConversation(cleanPhone).conversation;

    const now = new Date().toISOString();
    if (conv) {
      conv.status = data.status || '🟡 Pending';
      conv.lastInbound = data.lastInbound || now;
      if (data.outlookMessageId) conv.outlookMessageId = data.outlookMessageId;
      if (data.outlookThreadId) conv.outlookThreadId = data.outlookThreadId;
      if (data.name && (!conv.name || conv.name === 'Unknown Patient')) conv.name = data.name;
      conv.unreadCount = (conv.unreadCount || 0) + 1;
      conv.totalMessages = (conv.totalMessages || 0) + 1;
      conv.lastUpdated = now;
      this.persistClinical(tx => this.syncConversationToSql(conv, tx));
      return conv;
    } else {
      return this.createConversation(data);
    }
  }

  staffReplyConversation(data) {
    const cleanPhone = this.normalizePhone(data.phone);
    const now = new Date().toISOString();
    let conv = this.lookupConversation(cleanPhone).conversation;

    if (conv) {
      conv.status = data.status || '🟢 Active';
      conv.lastOutbound = data.lastOutbound || now;
      conv.unreadCount = 0;
      conv.totalMessages = (conv.totalMessages || 0) + 1;
      if (data.outlookMessageId) conv.outlookMessageId = data.outlookMessageId;
      if (data.outlookThreadId) conv.outlookThreadId = data.outlookThreadId;
      if (conv.lastInbound) {
        conv.responseTimeMin = Math.round((new Date(now).getTime() - new Date(conv.lastInbound).getTime()) / 60000);
      }
      conv.lastUpdated = now;
      this.persistClinical(tx => this.syncConversationToSql(conv, tx));
      return conv;
    }
    return null;
  }

  updateConversation(phone, updates) {
    const cleanPhone = this.normalizePhone(phone);
    const conv = this.lookupConversation(cleanPhone).conversation;
    if (!conv) return null;

    Object.assign(conv, updates, { lastUpdated: new Date().toISOString() });
    this.persistClinical(tx => this.syncConversationToSql(conv, tx));
    return conv;
  }

  // ─── MESSAGES ───────────────────────────────────────────────────────────────

  getAllMessages(phone = null) {
    const cleanPhone = phone && this.normalizePhone(phone);
    return !cleanPhone
      ? this.data.messages
      : this.data.messages.filter(m => this.isSamePhone(m.phone, cleanPhone));
  }

  async getMessage(id) {
    return rowToMessage(await db.get('SELECT * FROM messages WHERE id = ?', [id]));
  }

  buildInboundMessage(data) {
    const now = new Date();
    const cleanPhone = this.normalizePhone(data.phone);
    const asian = getAsianDateTime(data.timestamp || now);

    const mediaFilename = data.mediaFilename || data.filename || '';
    return {
      id: this.nextRecordId(),
      timestamp: data.timestamp || now.toISOString(),
      date: asian.date,
      time: asian.time,
      hour: now.getHours(),
      dayOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()],
      phone: cleanPhone,
      name: data.name || '',
      direction: '📥 Inbound',
      messageText: data.messageText || data.text || data.message || '',
      mediaType: data.mediaType || 'text',
      mediaFilename,
      mediaUrl: mediaFilename ? `/api/media/view/${encodeURIComponent(mediaFilename)}` : '',
      handledBy: data.handledBy || 'bridge',
      responseTimeMin: null,
      outlookMessageId: data.outlookMessageId || '',
      conversationId: data.conversationId || data.outlookThreadId || '',
      deliveryStatus: data.deliveryStatus || 'delivered'
    };
  }

  logInboundMessage(data) {
    const msg = this.buildInboundMessage(data);
    this.data.messages.push(msg);

    // Auto-touch or create conversation
    this.touchConversation({
      phone: msg.phone,
      name: data.name,
      lastInbound: msg.timestamp,
      ...(data.preserveOutlookThread ? {} : { outlookMessageId: msg.outlookMessageId, outlookThreadId: msg.conversationId })
    });

    this.persistClinical(tx => this.syncMessageToSql(msg, tx));
    return msg;
  }

  logOutboundMessage(data) {
    const now = new Date();
    const cleanPhone = this.normalizePhone(data.phone);
    const asian = getAsianDateTime(now);

    const mediaFilename = data.mediaFilename || data.filename || '';
    const msg = {
      id: this.nextRecordId(),
      timestamp: data.timestamp || now.toISOString(),
      date: asian.date,
      time: asian.time,
      hour: now.getHours(),
      dayOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()],
      phone: cleanPhone,
      name: data.name || data.handledBy || 'Hospital Staff',
      direction: '📤 Outbound',
      messageText: data.messageText || data.text || data.replyText || '',
      mediaType: data.mediaType || 'text',
      mediaFilename,
      mediaUrl: mediaFilename ? `/api/media/view/${encodeURIComponent(mediaFilename)}` : '',
      handledBy: data.handledBy || 'Dr. Staff',
      staffUserId: data.staffUserId ?? null,
      staffEmployeeId: data.staffEmployeeId || null,
      responseTimeMin: data.responseTimeMin || null,
      outlookMessageId: data.outlookMessageId || '',
      conversationId: data.conversationId || '',
      deliveryStatus: data.deliveryStatus || 'sent'
    };

    this.data.messages.push(msg);

    // Outlook sends are recorded separately from the active inbound routing anchor.
    if (msg.deliveryStatus === 'sent') {
      this.staffReplyConversation({ phone: cleanPhone, lastOutbound: msg.timestamp });
    }

    this.persistClinical(tx => this.syncMessageToSql(msg, tx));
    return msg;
  }

  // ─── MEDIA ──────────────────────────────────────────────────────────────────

  getAllMedia() {
    return this.data.media;
  }

  buildInboundMedia(data) {
    const now = new Date();
    const cleanPhone = this.normalizePhone(data.phone);
    const filename = data.filename || data.fileName || data.attachmentFileName || 'attachment';

    return {
      id: this.nextRecordId(),
      timestamp: data.timestamp || now.toISOString(),
      date: now.toISOString().split('T')[0],
      phone: cleanPhone,
      name: data.name || '',
      direction: '📥 Inbound',
      mediaType: data.mediaType || 'document',
      filename,
      mediaUrl: `/api/media/view/${encodeURIComponent(filename)}`,
      mimeType: data.mimeType || 'application/octet-stream',
      caption: data.caption || data.message || '',
      whatsappMediaId: data.whatsappMediaId || data.mediaId || '',
      outlookMessageId: data.outlookMessageId || '',
      sizeEst: data.sizeEst || data.size || 'Unknown'
    };
  }

  logInboundMedia(data) {
    const item = this.buildInboundMedia(data);
    this.data.media.unshift(item);

    const conv = this.lookupConversation(item.phone).conversation;
    if (conv) {
      conv.mediaCount = (conv.mediaCount || 0) + 1;
    }

    this.persistClinical(tx => this.syncMediaToSql(item, tx));
    return item;
  }

  logOutboundMedia(data) {
    const now = new Date();
    const cleanPhone = this.normalizePhone(data.phone);
    const filename = data.filename || data.fileName || 'attachment';

    const item = {
      id: this.nextRecordId(),
      timestamp: data.timestamp || now.toISOString(),
      date: now.toISOString().split('T')[0],
      phone: cleanPhone,
      name: data.name || 'Hospital Staff',
      direction: '📤 Outbound',
      mediaType: data.mediaType || 'document',
      filename,
      mediaUrl: `/api/media/view/${encodeURIComponent(filename)}`,
      mimeType: data.mimeType || data.contentType || 'application/octet-stream',
      caption: data.caption || '',
      whatsappMediaId: '',
      outlookMessageId: data.outlookMessageId || '',
      sizeEst: data.sizeEst || 'Unknown'
    };

    this.data.media.unshift(item);

    const conv = this.data.conversations.find(c => this.normalizePhone(c.phone) === cleanPhone);
    if (conv) {
      conv.mediaCount = (conv.mediaCount || 0) + 1;
    }

    this.persistClinical(tx => this.syncMediaToSql(item, tx));
    return item;
  }

  commitQueuedInbound(job, message, attachment, errorCode) {
    return new Promise((resolve, reject) => {
      this.inboundCommits.push({ job, message, attachment, errorCode, resolve, reject });
      if (this.inboundCommits.length === 1) {
        setImmediate(() => {
          const batch = this.inboundCommits.splice(0);
          this.serializeClinical(() => this.commitInboundBatch(batch)).then(
            results => batch.forEach((record, index) => record.resolve(results[index])),
            error => batch.forEach(record => record.reject(error))
          );
        });
      }
    });
  }

  async commitInboundBatch(batch) {
    // Workers finishing in the same tick share the SQLite commit and disk sync.
    const updated = new Map();
    const results = await db.transaction(async tx => {
      const committed = [];
      for (const { job, message, attachment, errorCode } of batch) {
        const completed = await tx.run(`UPDATE whatsapp_inbox
          SET payload = NULL, completed_at = ?, last_error = ?
          WHERE seq = ? AND payload IS NOT NULL`, [Date.now(), errorCode, job.seq]);
        if (!completed.changes) {
          committed.push(null);
          continue;
        }

        const old = this.lookupConversation(message.phone).conversation;
        const phone = old?.phone || this.normalizePhone(message.phone);
        const existing = updated.get(phone) || old;
        const msg = this.buildInboundMessage({ ...message, phone });
        const item = attachment ? this.buildInboundMedia({ ...attachment, phone }) : null;
        const conversation = existing ? {
          ...existing,
          name: existing.name && existing.name !== 'Unknown Patient' ? existing.name : message.name || existing.name,
          status: '🟡 Pending',
          lastInbound: msg.timestamp,
          lastUpdated: new Date().toISOString(),
          unreadCount: (existing.unreadCount || 0) + 1,
          totalMessages: (existing.totalMessages || 0) + 1,
          mediaCount: (existing.mediaCount || 0) + Number(Boolean(item)),
          outlookThreadId: message.outlookThreadId || existing.outlookThreadId,
          outlookMessageId: message.outlookMessageId || existing.outlookMessageId
        } : this.buildConversation({
          phone, name: message.name, firstContact: msg.timestamp, lastInbound: msg.timestamp,
          mediaCount: Number(Boolean(item)), outlookThreadId: message.outlookThreadId, outlookMessageId: message.outlookMessageId
        });

        await this.syncConversationToSql(conversation, tx);
        await this.syncMessageToSql(msg, tx, false);
        if (item) await this.syncMediaToSql(item, tx, false);
        updated.set(phone, conversation);
        committed.push({ message: msg, media: item, conversation });
      }
      return committed;
    });

    for (const [phone, conversation] of updated) {
      const existing = this.conversationsByPhone.get(phone);
      if (existing) Object.assign(existing, conversation);
      else {
        this.data.conversations.unshift(conversation);
        this.indexConversation(conversation);
      }
    }
    for (const result of results) {
      if (!result) continue;
      this.data.messages.push(result.message);
      if (result.media) this.data.media.unshift(result.media);
    }
    return results;
  }

  // ─── CONFIG ─────────────────────────────────────────────────────────────────

  getConfig() {
    return this.data.config;
  }

  updateConfig(updates) {
    this.data.config = { ...this.data.config, ...updates };
    this.save();
    return this.data.config;
  }

  // ─── INTEGRATIONS & CREDENTIALS ─────────────────────────────────────────────

  maskSecret(val) {
    if (!val || typeof val !== 'string') return '';
    if (val.length <= 8) return '••••••••';
    return `${val.substring(0, 4)}••••••••${val.substring(val.length - 4)}`;
  }

  getIntegrations(unmasked = false) {
    const raw = this.data.config.integrations || {
      whatsapp: {},
      outlook: {}
    };

    if (unmasked) {
      return raw;
    }

    return {
      whatsapp: {
        phoneNumberId: raw.whatsapp?.phoneNumberId || '',
        wabaId: raw.whatsapp?.wabaId || '',
        verifyToken: raw.whatsapp?.verifyToken || 'dmh_hospital_secure_token_2026',
        tokenMasked: this.maskSecret(raw.whatsapp?.token),
        hasToken: !!raw.whatsapp?.token,
        appSecretMasked: this.maskSecret(raw.whatsapp?.appSecret),
        hasAppSecret: !!raw.whatsapp?.appSecret
      },
      outlook: {
        mailboxEmail: raw.outlook?.mailboxEmail || '',
        clientId: raw.outlook?.clientId || '',
        tenantId: raw.outlook?.tenantId || '',
        clientSecretMasked: this.maskSecret(raw.outlook?.clientSecret),
        hasClientSecret: !!raw.outlook?.clientSecret,
        hasRefreshToken: !!raw.outlook?.refreshToken,
        clientState: raw.outlook?.clientState || '',
        renewIntervalHours: raw.outlook?.renewIntervalHours || ''
      }
    };
  }

  updateIntegrations(updates) {
    if (!this.data.config.integrations) {
      this.data.config.integrations = { whatsapp: {}, outlook: {} };
    }

    const current = this.data.config.integrations;

    if (updates.whatsapp) {
      current.whatsapp = {
        ...current.whatsapp,
        phoneNumberId: updates.whatsapp.phoneNumberId !== undefined ? updates.whatsapp.phoneNumberId : current.whatsapp.phoneNumberId,
        wabaId: updates.whatsapp.wabaId !== undefined ? updates.whatsapp.wabaId : current.whatsapp.wabaId,
        verifyToken: updates.whatsapp.verifyToken !== undefined ? updates.whatsapp.verifyToken : current.whatsapp.verifyToken,
        token: (updates.whatsapp.token && !updates.whatsapp.token.includes('••')) ? updates.whatsapp.token : current.whatsapp.token,
        appSecret: (updates.whatsapp.appSecret && !updates.whatsapp.appSecret.includes('••')) ? updates.whatsapp.appSecret : current.whatsapp.appSecret
      };
    }

    if (updates.outlook) {
      current.outlook = {
        ...current.outlook,
        mailboxEmail: updates.outlook.mailboxEmail !== undefined ? updates.outlook.mailboxEmail : current.outlook.mailboxEmail,
        clientId: updates.outlook.clientId !== undefined ? updates.outlook.clientId : current.outlook.clientId,
        tenantId: updates.outlook.tenantId !== undefined ? updates.outlook.tenantId : current.outlook.tenantId,
        clientState: updates.outlook.clientState !== undefined ? updates.outlook.clientState : current.outlook.clientState,
        renewIntervalHours: updates.outlook.renewIntervalHours === undefined
          ? current.outlook.renewIntervalHours
          : (updates.outlook.renewIntervalHours === '' ? '' : Number(updates.outlook.renewIntervalHours)),
        clientSecret: (updates.outlook.clientSecret && !updates.outlook.clientSecret.includes('••')) ? updates.outlook.clientSecret : current.outlook.clientSecret,
        refreshToken: updates.outlook.refreshToken !== undefined ? updates.outlook.refreshToken : current.outlook.refreshToken,
        accessTokenCache: updates.outlook.accessTokenCache !== undefined ? updates.outlook.accessTokenCache : current.outlook.accessTokenCache,
        accessTokenExpiry: updates.outlook.accessTokenExpiry !== undefined ? updates.outlook.accessTokenExpiry : current.outlook.accessTokenExpiry
      };
    }

    this.save();
    return this.getIntegrations(false);
  }

  clearAllData() {
    return this.serializeClinical(async () => {
      this.createBackup('pre_clear');
      await db.clearAllData();
      this.data.conversations = [];
      this.data.messages = [];
      this.data.media = [];
      this.conversationsByPhone.clear();
      this.conversationsBySuffix.clear();
      return { success: true, count: 0 };
    });
  }
}

export const dataStore = new DataStore();
