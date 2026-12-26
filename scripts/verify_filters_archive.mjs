import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import sqlite3 from 'sqlite3';
import { hospitalDate, latestMessageTimes, matchesHospitalRange } from '../src/data/hospitalDates.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dmh-release-fixture-'));
const dbFile = path.join(fixture, 'server/data/hospital.db');
const roleEmails = { admin: 'shared@example.invalid', mediclaim_admin: 'shared@example.invalid', staff: 'shared@example.invalid' };
const password = crypto.randomBytes(16).toString('hex');
const temporaryPassword = crypto.randomBytes(18).toString('base64url');
const target = '919000003001';
const other = '919000003002';
const secret = crypto.randomBytes(32).toString('hex');
const key = crypto.randomBytes(32).toString('hex');
const cutoff = Date.parse('2026-11-27T18:30:00.000Z');
const before = new Date(cutoff - 1).toISOString();
const after = new Date(cutoff + 1).toISOString();
const mock = `
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === process.env.DMH_FIXTURE_ORIGIN) return realFetch(input, init);
  if (url.hostname === 'graph.facebook.com' && url.pathname.endsWith('/test-sender/messages')) {
    const payload = JSON.parse(init.body);
    if (payload.type !== 'document') throw new Error('Unexpected fixture message');
    await fs.appendFile('fixture-names.jsonl', JSON.stringify(payload.document.filename) + '\\n', { mode: 0o600 });
    return Response.json({ messages: [{id: crypto.randomUUID()}] });
  }
  if (url.hostname === 'graph.facebook.com' && url.pathname.endsWith('/test-sender/media')) {
    return Response.json({ id: crypto.randomUUID() });
  }
  if (url.hostname === 'graph.facebook.com' && /\\/archive-(pdf|image)$/.test(url.pathname)) {
    return Response.json({ url: 'https://lookaside.fbsbx.com' + url.pathname });
  }
  if (url.hostname === 'lookaside.fbsbx.com' && /\\/archive-(pdf|image)$/.test(url.pathname)) {
    return new Response(url.pathname.endsWith('image') ? 'fixture image' : '%PDF-1.4\\nincoming fixture');
  }
  throw new Error('Fixture cannot contact an external provider');
};
`;

function sql(action, statement, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbFile);
    const finish = (error, result) => db.close(() => error ? reject(error) : resolve(result));
    if (action === 'exec') db.exec(statement, finish);
    else db[action](statement, params, finish);
  });
}

const bind = net.createServer();
await new Promise(resolve => bind.listen(0, '127.0.0.1', resolve));
const port = bind.address().port;
await new Promise(resolve => bind.close(resolve));
const origin = 'http://127.0.0.1:' + port;
let child;
let log = '';

function request(url, { token, body, form, headers = {} } = {}) {
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  return fetch(origin + url, {
    method: body || form ? 'POST' : 'GET',
    headers,
    body: form || (body ? JSON.stringify(body) : undefined),
    signal: AbortSignal.timeout(20000)
  });
}

async function expect(url, status, options) {
  const response = await request(url, options);
  assert.equal(response.status, status, url);
  return response.json();
}

const employeeIds = { admin: 'FIX-ADMIN', mediclaim_admin: 'FIX-1', staff: 'FIX-2', secondAdmin: 'FIX-ADMIN-2' };

function login(role, expected, candidate, newPassword) {
  return expect('/api/auth/login', expected, { body: { employeeId: employeeIds[role], password: candidate, newPassword } });
}

async function until(check) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await check().catch(() => false);
    if (result) return result;
    await sleep(50);
  }
  throw new Error('Fixture state did not become ready');
}

function upload(token, operation, suffix) {
  const form = new FormData();
  form.set('phone', '919000003003');
  form.set('text', 'outbound ' + suffix);
  form.set('file', new Blob(['%PDF-1.4\n' + suffix], { type: 'application/pdf' }), 'document.pdf');
  return expect('/api/conversations/reply', 201, { token, form, headers: { 'Idempotency-Key': operation } });
}

async function verifyArchives(admin) {
  const date = String(Math.floor(Date.now() / 1000));
  const signedWebhook = {
    object: 'whatsapp_business_account',
    entry: [{ id: '123456789', changes: [{ field: 'messages', value: {
      metadata: { phone_number_id: 'test-sender' },
      messages: [
        { id: 'fixture-in-pdf', from: '919000003004', timestamp: date, type: 'document',
          document: { id: 'archive-pdf', filename: 'document.pdf', mime_type: 'application/pdf' } },
        { id: 'fixture-in-image', from: '919000003004', timestamp: date, type: 'image',
          image: { id: 'archive-image', filename: 'Photo.JPG', mime_type: 'image/jpeg' } }
      ]
    } }] }]
  };
  const signature = crypto.createHmac('sha256', secret).update(JSON.stringify(signedWebhook)).digest('hex');
  const webhook = () => expect('/api/webhooks/whatsapp', 200, {
    body: signedWebhook, headers: { 'X-Hub-Signature-256': 'sha256=' + signature }
  });
  const operation = crypto.randomUUID();
  const [first, second] = await Promise.all([
    upload(admin.token, operation, 'one'),
    upload(admin.token, crypto.randomUUID(), 'two'),
    webhook()
  ]);
  const data = await until(async () => {
    const snapshot = await expect('/api/bootstrap', 200, { token: admin.token });
    return snapshot.media.some(file => file.filename === 'Photo.JPG') && snapshot;
  });
  const inbound = data.media.find(file => file.direction.includes('Inbound') && /^document/.test(file.filename));
  assert(inbound, 'Inbound PDF was archived');
  const names = [first.message.mediaFilename, second.message.mediaFilename, inbound.filename];
  assert.deepEqual(new Set(names), new Set(['document.pdf', 'document(1).pdf', 'document(2).pdf']));
  const expectedFiles = [[names[0], 'one'], [names[1], 'two'], [inbound.filename, 'incoming fixture'], ['original-archive.pdf', 'old']];
  for (const [filename, text] of expectedFiles) {
    const result = await request('/api/media/download/' + encodeURIComponent(filename), { token: admin.token });
    assert.equal(result.status, 200);
    assert.equal(await result.text(), '%PDF-1.4\n' + text);
    assert(result.headers.get('content-disposition').includes('filename="' + filename + '"'));
  }
  const printable = await request('/api/media/print-source/' + encodeURIComponent(inbound.filename), { token: admin.token });
  assert.equal(printable.status, 200);
  assert.match(await printable.text(), /^%PDF-/);
  assert.equal((await webhook()).status, 'received');
  const repeat = await upload(admin.token, operation, 'one');
  assert.equal(repeat.message.id, first.message.id);
  const sentNames = (await fs.readFile(path.join(fixture, 'fixture-names.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(new Set(sentNames), new Set(names.slice(0, 2)));
  assert.equal(sentNames.length, 2);
  assert.equal((await sql('get', 'SELECT COUNT(*) AS count FROM attachment_names')).count, 4);
  assert.equal((await sql('get', "SELECT COUNT(*) AS count FROM whatsapp_inbox WHERE provider_id = 'fixture-in-pdf'")).count, 1);
  assert.deepEqual(await fs.readdir(path.join(fixture, 'server/data/media_staging')), []);
}

async function verifyLogin(admin) {
  assert.deepEqual(await login('admin', 401, 'incorrect'), {
    success: false, error: 'Invalid credentials. Incorrect password.'
  });
  const path = '/api/auth/recovery/';
  for (const route of ['start', 'verify', 'password', 'phone/start', 'phone/verify']) {
    assert.equal((await request(path + route, { token: admin.token, body: {} })).status, 404, route);
  }
  assert.equal((await request(path + 'phone', { token: admin.token })).status, 404);

  assert.deepEqual(await login('secondAdmin', 200, temporaryPassword), { success: true, passwordSetupRequired: true });
  const secondAdmin = await login('secondAdmin', 200, temporaryPassword, password);
  assert.equal(secondAdmin.user.role, 'admin');
  await login('secondAdmin', 401, temporaryPassword);
  await expect('/api/bootstrap', 200, { token: secondAdmin.token });
}

async function verifyBrowser() {
  const module = process.env.DMH_PLAYWRIGHT_MODULE;
  if (!module) return;
  const { chromium } = createRequire(import.meta.url)(module);
  const browser = await chromium.launch({ executablePath: process.env.DMH_CHROME_BINARY, headless: true });
  try {
    const context = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
    await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(cutoff + 60000));
    await page.goto(origin);
    await page.getByLabel('DMH Employee ID').fill(employeeIds.admin);
    await page.getByLabel('Password', { exact: true }).fill('incorrect');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByText('Invalid credentials. Incorrect password.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Forgot password/i }).count(), 0);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();

    const recent = page.locator('.dmh-card').filter({ has: page.getByRole('heading', { name: 'Recent Activity' }) });
    const health = page.getByRole('heading', { name: 'DMH Bridge System Health' });
    await recent.getByText('after midnight', { exact: true }).waitFor();
    assert.equal(await recent.getByText('before midnight', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Past 7 Days' }).click();
    await recent.getByText('before midnight', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'All Time' }).click();
    await recent.getByText('other history', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Specific date' }).click();
    await page.getByLabel('Overview date', { exact: true }).fill('2026-11-27');
    await recent.getByText('before midnight', { exact: true }).waitFor();
    assert.equal(await recent.getByText('after midnight', { exact: true }).count(), 0);
    assert(await health.isVisible());

    await page.getByRole('button', { name: /^Conversations/ }).first().click();
    await page.getByLabel('Most recent message date').fill('2026-11-28');
    const midnight = page.locator('.conv-item').filter({ hasText: 'Midnight Patient' });
    const otherPatient = page.locator('.conv-item').filter({ hasText: 'Other Patient' });
    await midnight.waitFor();
    assert.equal(await otherPatient.count(), 0);
    await page.getByPlaceholder('Search patients...').fill('Other');
    assert.equal(await midnight.count(), 0);
    await page.getByPlaceholder('Search patients...').clear();
    await page.getByRole('button', { name: 'Resolved', exact: true }).click();
    assert.equal(await midnight.count(), 0);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await midnight.click();
    await page.locator('.chat-bubble').getByText('before midnight', { exact: true }).waitFor();
    await page.locator('.chat-bubble').getByText('after midnight', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'All Dates', exact: true }).click();
    await otherPatient.waitFor();
    await page.getByRole('button', { name: 'System Settings', exact: true }).click();
    await page.getByRole('heading', { name: 'Meta WhatsApp Cloud API', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Recovery phone number', exact: true }).count(), 0);
  } finally {
    await browser.close();
  }
}

try {
  assert.equal(hospitalDate(before), '2026-11-27');
  assert.equal(hospitalDate(after), '2026-11-28');
  assert(matchesHospitalRange({ timestamp: after }, 'today', '', cutoff + 60000));
  assert(!matchesHospitalRange({ timestamp: before }, 'today', '', cutoff + 60000));
  assert(matchesHospitalRange({ timestamp: new Date(cutoff - 7 * 86400000).toISOString() }, '7days', '', cutoff));
  assert(!matchesHospitalRange({ timestamp: new Date(cutoff - 7 * 86400000 - 1).toISOString() }, '7days', '', cutoff));
  assert.equal(latestMessageTimes([
    { phone: '+' + target, direction: 'Outbound', timestamp: after }, { phone: target, direction: 'Inbound', timestamp: before }
  ]).values().next().value, cutoff + 1);

  await fs.cp(path.join(project, 'server'), path.join(fixture, 'server'), {
    recursive: true, filter: file => file !== path.join(project, 'server/data')
  });
  await fs.symlink(path.join(project, 'node_modules'), path.join(fixture, 'node_modules'), 'dir');
  await fs.symlink(path.join(project, 'dist'), path.join(fixture, 'dist'), 'dir');
  await fs.copyFile(path.join(project, 'package.json'), path.join(fixture, 'package.json'));
  await fs.mkdir(path.join(fixture, 'server/data/media_archive'), { recursive: true });
  await fs.mkdir(path.join(fixture, '.dmh-deploy'), { mode: 0o700 });
  await fs.writeFile(path.join(fixture, '.dmh-deploy/session-signing.key'), key, { mode: 0o600 });
  await fs.writeFile(path.join(fixture, 'mock.mjs'), mock);
  await fs.writeFile(path.join(fixture, 'server/data/media_archive/original-archive.pdf'), '%PDF-1.4\nold');
  await fs.writeFile(path.join(fixture, 'server/data/store.json'), JSON.stringify({ config: {
    slaResponseMinutes: 60, integrations: { outlook: {}, whatsapp: {} }, graphSubscription: {}
  } }));
  await sql('exec', await fs.readFile(path.join(fixture, 'server/db/schema.sql'), 'utf8'));
  for (const [account, email] of Object.entries({ ...roleEmails, secondAdmin: 'second-admin@example.invalid' })) {
    const pendingSetup = account === 'secondAdmin';
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = crypto.pbkdf2Sync(pendingSetup ? temporaryPassword : password, salt, 100000, 64, 'sha512').toString('hex');
    const role = pendingSetup ? 'admin' : account;
    await sql('run', `INSERT INTO users (email,password_hash,salt,name,role,role_label,initials,created_at,employee_id,temporary_password_expires_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, [email, hash, salt, role, role, role, 'AA', before, employeeIds[account], pendingSetup ? Date.now() + 3600000 : null]);
  }
  await sql('run', 'INSERT INTO conversations (phone,name,last_inbound,last_outbound,status) VALUES (?,?,?,?,?)',
    [target, 'Midnight Patient', before, after, 'Active']);
  await sql('run', 'INSERT INTO conversations (phone,name,last_inbound,status) VALUES (?,?,?,?)',
    [other, 'Other Patient', before, 'Pending']);
  const historicMessages = [
    [target, 'Midnight Patient', before, 'Inbound', 'before midnight'],
    [target, 'Midnight Patient', after, 'Outbound', 'after midnight'],
    [other, 'Other Patient', before, 'Inbound', 'other history']
  ];
  for (const [index, message] of historicMessages.entries()) {
    await sql('run', 'INSERT INTO messages (id,phone,name,timestamp,direction,message_text) VALUES (?,?,?,?,?,?)',
      [index + 1, ...message]);
  }

  const env = {
    ...process.env, PORT: String(port), DMH_LISTEN_HOST: '127.0.0.1', DMH_LIVE_MESSAGING: '1',
    DMH_FIXTURE_ORIGIN: origin, WHATSAPP_TOKEN: 'fixture', WHATSAPP_PHONE_NUMBER_ID: 'test-sender',
    WHATSAPP_APP_SECRET: secret, WHATSAPP_WABA_ID: '123456789'
  };
  for (const name of ['JWT_SECRET', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_TENANT_ID', 'MAILBOX_EMAIL']) delete env[name];
  child = spawn(process.execPath, ['--import', './mock.mjs', 'server/server.js'], {
    cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe']
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-12000); });
  await until(async () => (await request('/api/health')).ok);
  const admin = await login('admin', 200, password);
  await verifyLogin(admin);
  await verifyArchives(admin);
  await verifyBrowser();
  console.log('Verified ID sign-in, temporary setup, removed recovery endpoints, concurrent attachment names, original downloads and print, replay deduplication, and Kolkata date boundaries.');
} catch (error) {
  console.error(log);
  throw error;
} finally {
  if (child && child.exitCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  await fs.rm(fixture, { recursive: true, force: true, maxRetries: 4 });
}
