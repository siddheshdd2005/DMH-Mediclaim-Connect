import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import sqlite3 from 'sqlite3';

const project = fileURLToPath(new URL('../', import.meta.url));
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dmh-employee-test-'));
const dataDir = path.join(fixture, 'server/data');
const mediaDir = path.join(dataDir, 'media_archive');
const dbFile = path.join(dataDir, 'hospital.db');
const targetPhone = '919123450011';
const resolutionPatient = { phone: '919123450023', name: 'Resolution-only patient', status: 'Active' };
const resolutionPath = '/api/conversations/' + resolutionPatient.phone;
const password = crypto.randomBytes(16).toString('hex');
const whatsapp = {
  phoneNumberId: 'test-channel', wabaId: 'test-waba',
  token: 'fixture-token', appSecret: 'fixture-secret', verifyToken: 'fixture-verify'
};
let child;
let log = '';

function sql(method, statement, params = []) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(dbFile);
    const done = (error, result) => database.close(() => error ? reject(error) : resolve(result));
    if (method === 'exec') database.exec(statement, done);
    else database[method](statement, params, done);
  });
}

function makePdf() {
  const text = 'BT /F1 18 Tf 30 100 Td (Fixture print page) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    ...[1, 2].map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + text.length + ' >>\nstream\n' + text + '\nendstream'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const start = pdf.length;
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return start;
  });
  const xref = pdf.length;
  return pdf + 'xref\n0 7\n0000000000 65535 f \n'
    + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
}

const bind = net.createServer();
await new Promise(resolve => bind.listen(0, '127.0.0.1', resolve));
const port = bind.address().port;
await new Promise(resolve => bind.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const snapshot = new Date().toISOString();
const mock = [
  'const fetchReal = globalThis.fetch;',
  'globalThis.fetch = async (input, init) => {',
  '  const url = new URL(input instanceof Request ? input.url : input);',
  '  if (url.origin === process.env.DMH_TEST_ORIGIN) return fetchReal(input, init);',
  '  if (url.hostname === "graph.facebook.com" && url.pathname.endsWith("/messages")) {',
  '    const reply = JSON.parse(init.body).text.body;',
  '    if (!["Signed reply", "Manager reply"].includes(reply)) throw new Error("Unexpected test send");',
  '    return Response.json({messages: [{id:"fixture-outbound-" + reply}]});',
  '  }',
  '  throw new Error("Test cannot contact providers: " + url.hostname);',
  '};'
].join('\n');

async function start() {
  const env = {
    ...process.env, DMH_LIVE_MESSAGING: '1', DMH_LISTEN_HOST: '127.0.0.1',
    PORT: String(port), DMH_TEST_ORIGIN: origin
  };
  for (const name of ['JWT_SECRET', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_TENANT_ID', 'MAILBOX_EMAIL',
    'WHATSAPP_APP_SECRET', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_WABA_ID', 'WHATSAPP_VERIFY_TOKEN']) {
    delete env[name];
  }
  child = spawn(process.execPath, ['--import', './mock-provider.mjs', 'server/server.js'], {
    cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe']
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { log = (log + chunk).slice(-12000); });
  }
  for (let n = 0; n < 150; n++) {
    if (child.exitCode !== null) throw new Error('Server exited during startup');
    if (await http('/api/health').then(res => res.ok).catch(() => false)) return;
    await sleep(40);
  }
  throw new Error('Server did not become ready');
}

async function stop() {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const done = once(child, 'exit');
  child.kill();
  await done;
}

function http(url, options = {}) {
  return fetch(origin + url, { signal: AbortSignal.timeout(35000), ...options });
}

async function login(identifier, expected = 200, credentials = password, newPassword) {
  const result = await http('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId: identifier, password: credentials, newPassword })
  });
  assert.equal(result.status, expected, 'Login ' + identifier);
  return { cookie: result.headers.get('set-cookie')?.split(';')[0], ...(await result.json()) };
}

async function readTemporaryPassword(response, expectedStatus) {
  assert.equal(response.status, expectedStatus);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const data = await response.json();
  assert.match(data.temporaryPassword, /^[A-Za-z0-9_-]{24}$/);
  const validity = 48 * 60 * 60 * 1000;
  assert(data.expiresAt <= Date.now() + validity && data.expiresAt > Date.now() + validity - 10000);
  return data;
}

async function activate(employeeId, temporaryPassword, newPassword = password) {
  const setup = await login(employeeId, 200, temporaryPassword);
  assert.deepEqual(setup, { success: true, passwordSetupRequired: true, cookie: undefined });
  await login(employeeId, 400, temporaryPassword, 'a'.repeat(7));
  await login(employeeId, 400, temporaryPassword, temporaryPassword);
  const session = await login(employeeId, 200, temporaryPassword, newPassword);
  assert.equal(session.user.employeeId, employeeId);
  await login(employeeId, 401, temporaryPassword, newPassword);
  return session;
}

function api(session, url, method = 'GET', body) {
  return http(url, {
    method,
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const key = crypto.randomBytes(32).toString('hex');

async function checkBrowser(admin, mediclaim) {
  const location = process.env.DMH_PLAYWRIGHT_MODULE;
  if (!location) return;
  const { chromium } = createRequire(import.meta.url)(location);
  const nativePrint = process.env.DMH_NATIVE_PRINT === '1';
  const browser = await chromium.launch({ headless: !nativePrint, executablePath: process.env.DMH_CHROME_BINARY });
  try {
    async function pageFor(session) {
      const context = await browser.newContext();
      await context.route('**/*', route => route.request().url().startsWith(origin)
        ? route.continue() : route.abort());
      await context.addInitScript(session => {
        if (session) {
          localStorage.setItem('dmh_auth_token', session.token);
          localStorage.setItem('dmh_auth_user', JSON.stringify(session.user));
        }
        window.print = () => { window.printCalls = (window.printCalls || 0) + 1; };
      }, session);
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(origin);
      return page;
    }
    const page = await pageFor(admin);
    await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
    assert.equal(await page.getByText('Tele-Triage Sim', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Automation Engine', exact: true }).click();
    await page.getByText(/Live Execution Trace Log/).waitFor();
    assert.equal(await page.getByText('Inbound delivery tests', { exact: true }).count(), 0);
    const sidebar = page.locator('#main-sidebar');
    const sidebarItems = await sidebar.locator('.sidebar-item-label').allTextContents();
    const settingsIndex = sidebarItems.indexOf('System Settings');
    assert(settingsIndex > 0);
    assert.equal(sidebarItems[settingsIndex - 1], 'Staff Registry');
    await sidebar.getByRole('button', { name: 'System Settings', exact: true }).click();
    await page.getByText('Microsoft 365 Outlook Graph', { exact: true }).waitFor();
    assert.equal(await page.locator('.content-shell').getByRole('button', { name: 'Staff Registry', exact: true }).count(), 0);
    await sidebar.getByRole('button', { name: 'Staff Registry', exact: true }).click();
    await page.getByRole('heading', { name: 'Hospital Staff Registry' }).waitFor();
    const adminRow = page.getByRole('row').filter({ hasText: admin.user.employeeId });
    await adminRow.getByRole('cell', { name: 'Super Administrator', exact: true }).waitFor();
    assert.equal(await adminRow.getByRole('button').count(), 0);
    assert.equal(await page.getByRole('option', { name: 'Mediclaim Administrator' }).count(), 1);
    await page.getByLabel('Employee name').fill('Browser Employee');
    await page.getByLabel('DMH employee ID').fill('DMH-B01');
    const browserEmail = admin.user.email;
    await page.getByLabel('Work email').fill(browserEmail);
    assert.equal(await page.locator('.staff-login-form input[type=password]').count(), 0);
    await page.getByRole('button', { name: 'Create login' }).click();
    await page.getByText('Login created.', { exact: true }).waitFor();
    const temporaryDialog = page.getByRole('dialog', { name: 'Temporary password', exact: true });
    const temporaryPassword = await temporaryDialog.getByLabel('Temporary password').inputValue();
    await temporaryDialog.getByRole('button', { name: 'Done' }).click();
    await temporaryDialog.waitFor({ state: 'detached' });

    const employeePage = await pageFor(null);
    await employeePage.getByLabel('DMH Employee ID').waitFor();
    assert.equal(await employeePage.getByRole('button', { name: /^(Super Admin|Staff) Login$/ }).count(), 0);
    assert.equal(await employeePage.getByLabel('Hospital Account Email').count(), 0);
    await employeePage.getByLabel('DMH Employee ID').fill(' dmh-b01 ');
    await employeePage.getByLabel('Password', { exact: true }).fill(temporaryPassword);
    await employeePage.getByRole('button', { name: 'Sign In', exact: true }).click();
    await employeePage.getByRole('heading', { name: 'Set your password' }).waitFor();
    assert.equal(await employeePage.locator('#main-sidebar').count(), 0);
    assert.equal(await employeePage.evaluate(() => localStorage.getItem('dmh_auth_token')), null);
    const initialPassword = crypto.randomBytes(4).toString('hex');
    await employeePage.getByLabel('New password', { exact: true }).fill(initialPassword);
    await employeePage.getByLabel('Confirm new password').fill(initialPassword);
    const activation = employeePage.waitForResponse(response => response.url().endsWith('/api/auth/login') && response.request().method() === 'POST');
    await employeePage.getByRole('button', { name: 'Set password and sign in' }).click();
    const activationResponse = await activation;
    assert.equal(activationResponse.status(), 200, 'Finish password setup in Chrome');
    await employeePage.getByRole('button', { name: 'Change Password', exact: true }).waitFor();
    assert.equal(await employeePage.getByRole('button', { name: 'Staff Registry', exact: true }).count(), 0);
    await employeePage.getByRole('button', { name: 'Change Password', exact: true }).click();
    const changeDialog = employeePage.getByRole('dialog', { name: 'Change Password', exact: true });
    const browserNewPassword = crypto.randomBytes(4).toString('hex');
    await changeDialog.getByLabel('Current password').fill(initialPassword);
    await changeDialog.getByLabel('New password', { exact: true }).fill(browserNewPassword);
    await changeDialog.getByLabel('Confirm new password').fill(browserNewPassword);
    await changeDialog.getByRole('button', { name: 'Save password' }).click();
    await changeDialog.getByRole('status').waitFor();
    await changeDialog.getByRole('button', { name: 'Done' }).click();
    await login('DMH-B01', 200, browserNewPassword);

    await employeePage.locator('.conv-item').filter({ hasText: resolutionPatient.name }).click();
    await employeePage.getByRole('heading', { name: 'No Messages', exact: true }).waitFor();
    const saved = employeePage.waitForResponse(response => response.url() === origin + resolutionPath
      && response.request().method() === 'PATCH' && response.ok());
    await employeePage.getByRole('button', { name: 'Resolve', exact: true }).click();
    const { resolution } = await (await saved).json();
    const timestamp = new Date(resolution.timestamp);
    const timeZone = 'Asia/Kolkata';
    const time = timestamp.toLocaleTimeString('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
    const date = timestamp.toLocaleDateString('en-IN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
    const formatted = time + ' • ' + date;
    const author = 'Browser Employee (DMH-B01)';
    const row = employeePage.getByRole('row').filter({ hasText: author });
    await employeePage.getByRole('button', { name: /^Overview/ }).click();
    await row.getByText(formatted, { exact: true }).waitFor();
    await row.getByText(resolutionPatient.name, { exact: true }).waitFor();
    await row.getByText(resolutionPatient.phone, { exact: true }).waitFor();
    await employeePage.reload();
    await employeePage.getByRole('button', { name: /^Overview/ }).click();
    await row.getByText(formatted, { exact: true }).waitFor();
    assert.equal(await row.count(), 1);

    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Reset Password for Browser Employee' }).click();
    const freshPassword = await temporaryDialog.getByLabel('Temporary password').inputValue();
    assert.notEqual(freshPassword, temporaryPassword);
    await temporaryDialog.getByRole('button', { name: 'Done' }).click();
    await employeePage.getByRole('button', { name: 'Sign In', exact: true }).waitFor();
    await employeePage.getByLabel('DMH Employee ID').fill('DMH-B01');
    await employeePage.getByLabel('Password', { exact: true }).fill(freshPassword);
    await employeePage.getByRole('button', { name: 'Sign In', exact: true }).click();
    await employeePage.getByRole('heading', { name: 'Set your password' }).waitFor();
    await employeePage.close();

    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Remove login for Browser Employee' }).click();
    await page.getByText('Login removed.', { exact: true }).waitFor();
    await page.getByLabel('Employee name').fill('Browser Employee');
    await page.getByLabel('DMH employee ID').fill('DMH-B01');
    await page.getByLabel('Work email').fill('browser-corrected@example.invalid');
    await page.getByRole('button', { name: 'Create login' }).click();
    await page.getByText('Login created.', { exact: true }).waitFor();
    const restoredPassword = await temporaryDialog.getByLabel('Temporary password').inputValue();
    assert.notEqual(restoredPassword, freshPassword);
    await temporaryDialog.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('cell', { name: 'browser-corrected@example.invalid' }).waitFor();
    await page.getByRole('button', { name: /^Conversations/ }).first().click();
    await page.locator('.conv-item').filter({ hasText: 'Fixture Patient' }).click();
    const inbound = page.locator('.chat-bubble.inbound').filter({ hasText: 'Received fixture chart' });
    const outbound = page.locator('.chat-bubble.outbound').filter({ hasText: 'Signed reply' });
    await outbound.getByText('Fixture Staff', { exact: true }).waitFor();
    for (const bubble of [inbound, outbound]) {
      const gap = await bubble.evaluate(element =>
        element.querySelector('.bubble-text').getBoundingClientRect().top -
        element.querySelector('.bubble-sender').getBoundingClientRect().bottom);
      assert(gap > 0 && gap < 16, 'Sender appears above the text with a small gap');
    }
    assert.equal(await outbound.getByRole('link', { name: 'Print', exact: true }).count(), 0);
    for (const [filename, count, selector] of [
      ['report.pdf', 2, '.attachment-pdf-page'],
      ['scan.png', 1, '.attachment-print-image'],
      ['letter.rtf', 1, '.attachment-pdf-page'],
      ['notes.txt', 1, 'pre']
    ]) {
      if (filename === 'letter.rtf' && process.env.DMH_SKIP_OFFICE_PRINT === '1') continue;
      const open = page.waitForEvent('popup');
      await page.locator('a.attachment-print-link').filter({ visible: true })
        .and(page.locator('a[href$="' + filename + '"]')).click();
      const printed = await open;
      await printed.waitForFunction(() => window.printCalls === 1);
      assert.equal(await printed.locator(selector).count(), count, filename);
      if (filename === 'notes.txt') assert.equal(await printed.locator('pre').textContent(), '<Fixture notes>\nSecond line');
      await printed.close();
    }
    await page.getByRole('button', { name: /^Files & Attachments/ }).first().click();
    await page.getByRole('heading', { name: 'Files & Attachments' }).waitFor();
    assert(await page.locator('a.attachment-print-link').count() >= 4);
    const mediclaimPage = await pageFor(mediclaim);
    await mediclaimPage.getByRole('button', { name: 'Staff Registry', exact: true }).click();
    await mediclaimPage.getByRole('heading', { name: 'Hospital Staff Registry' }).waitFor();
    await mediclaimPage.getByRole('cell', { name: 'LEGACY-STAFF', exact: true }).waitFor();
    assert.equal(await mediclaimPage.getByRole('row').filter({ hasText: admin.user.employeeId }).count(), 0);
    assert.equal(await mediclaimPage.getByRole('option', { name: 'Mediclaim Administrator' }).count(), 0);
    assert.equal(await mediclaimPage.getByRole('button', { name: 'System Settings', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Automation Engine', exact: true }).click();
    await page.getByRole('button', { name: 'RESOLVED', exact: true }).click();
    const logAuthor = page.getByText(author, { exact: true });
    await logAuthor.locator('xpath=..').getByText(`${resolutionPatient.name} (${resolutionPatient.phone}) • ${formatted}`, { exact: true }).waitFor();
    console.log('Chrome verified account management, print and reply UI, and resolution attribution in Recent Activity after reload and in admin logs.');
    if (nativePrint) {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send('Target.setDiscoverTargets', { discover: true });
      const nativeContext = await browser.newContext();
      const [name, value] = admin.cookie.split('=');
      await nativeContext.addCookies([{ name, value, url: origin }]);
      const nativePage = await nativeContext.newPage();
      await nativePage.goto(origin + '/attachment-print?file=report.pdf', { waitUntil: 'domcontentloaded' });
      let opened = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const { targetInfos } = await cdp.send('Target.getTargets');
        if (targetInfos.some(target => target.url.startsWith('chrome://print'))) {
          opened = true;
          break;
        }
        await sleep(100);
      }
      assert(opened, 'Chrome opened its native print preview for the selected attachment');
      console.log('Chrome opened native print preview for the protected PDF. The preview was closed without printing.');
    }
  } finally {
    await browser.close();
  }
}

try {
  const oldData = path.join(project, 'server/data');
  await fs.cp(path.join(project, 'server'), path.join(fixture, 'server'), {
    recursive: true, filter: source => source !== oldData && !source.startsWith(oldData + path.sep)
  });
  await fs.copyFile(path.join(project, 'package.json'), path.join(fixture, 'package.json'));
  await fs.symlink(path.join(project, 'node_modules'), path.join(fixture, 'node_modules'), 'dir');
  await fs.writeFile(path.join(fixture, 'mock-provider.mjs'), mock);
  await fs.mkdir(path.join(fixture, '.dmh-deploy'), { mode: 0o700 });
  await fs.writeFile(path.join(fixture, '.dmh-deploy/session-signing.key'), key, { mode: 0o600 });
  if (process.env.DMH_PLAYWRIGHT_MODULE) await fs.symlink(path.join(project, 'dist'), path.join(fixture, 'dist'), 'dir');
  await fs.mkdir(mediaDir, { recursive: true });
  const schema = await fs.readFile(path.join(fixture, 'server/db/schema.sql'), 'utf8');
  await sql('exec', schema.replace(/CREATE TABLE IF NOT EXISTS users \([\s\S]+?\n\);/, table => table
    .replace('email VARCHAR(255) NOT NULL', 'email VARCHAR(255) UNIQUE NOT NULL')
    .replace(/^  (temporary_password_expires_at|session_version) .+,\n/gm, '')));
  const config = {
    slaResponseMinutes: 60, staffRegistry: [{ name: 'Legacy registry entry' }],
    integrations: { whatsapp, outlook: {} }, graphSubscription: {}
  };
  await fs.writeFile(path.join(dataDir, 'store.json'), JSON.stringify({ config }));
  const originalAccounts = [];
  for (const role of ['admin', 'staff', 'mediclaim_admin']) {
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
    const email = 'old-' + role + '@example.invalid';
    await sql('run', 'INSERT INTO users (email,password_hash,salt,name,role,role_label,initials,created_at,employee_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [email, hash, salt, 'Legacy ' + role, role, 'Legacy role', 'LA', snapshot, '  legacy-' + role + ' ']);
    originalAccounts.push({ id: originalAccounts.length + 1, role, email, password_hash: hash, salt });
  }
  await sql('run', 'INSERT INTO conversations (phone,name,last_inbound) VALUES (?,?,?)', [targetPhone, 'Fixture Patient', snapshot]);
  const files = [
    ['report.pdf', 'document', 'application/pdf', makePdf()],
    ['scan.png', 'image', 'image/png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM3sAAAAASUVORK5CYII=', 'base64')],
    ['letter.rtf', 'document', 'application/rtf', '{\\rtf1\\ansi Fixture office document.\\par Second line.}'],
    ['notes.txt', 'document', 'text/plain', '<Fixture notes>\nSecond line'],
    ['outbound.pdf', 'document', 'application/pdf', makePdf()]
  ];
  for (let index = 0; index < files.length; index++) {
    const [filename, mediaType, mime, payload] = files[index];
    const inbound = filename !== 'outbound.pdf';
    const direction = inbound ? '📥 Inbound' : '📤 Outbound';
    await fs.writeFile(path.join(mediaDir, filename), payload);
    await sql('run', 'INSERT INTO media (id,phone,name,direction,timestamp,media_type,filename,mime_type) VALUES (?,?,?,?,?,?,?,?)',
      [index + 1, targetPhone, 'Fixture Patient', direction, snapshot, mediaType, filename, mime]);
    await sql('run', 'INSERT INTO messages (id,phone,name,direction,timestamp,message_text,media_type,media_filename,handled_by) VALUES (?,?,?,?,?,?,?,?,?)',
      [index + 1, targetPhone, 'Fixture Patient', direction, snapshot,
        index === 0 ? 'Received fixture chart' : filename, mediaType, filename, inbound ? 'bridge' : 'Historical staff']);
  }
  await sql('run', 'UPDATE messages SET staff_user_id = 2, staff_employee_id = ? WHERE id = 5', ['historical-id']);
  await sql('run', "UPDATE sqlite_sequence SET seq=20 WHERE name='users'");
  async function expectMigrationFailure(reason) {
    const migration = spawn(process.execPath, ['--input-type=module', '-e',
      "import { db } from './server/db/database.js'; await db.ready()"], {
      cwd: fixture, env: { ...process.env, DMH_LIVE_MESSAGING: '1', JWT_SECRET: key },
      stdio: ['ignore', 'ignore', 'pipe']
    });
    let stderr = '';
    migration.stderr.on('data', chunk => { stderr += chunk; });
    const [code] = await once(migration, 'close');
    assert.notEqual(code, 0);
    assert.match(stderr, reason);
    assert.deepEqual(await sql('all', 'SELECT id,role,email,password_hash,salt FROM users ORDER BY id'), originalAccounts);
    assert.match((await sql('get', "SELECT sql FROM sqlite_master WHERE name='users'")).sql, /UNIQUE NOT NULL/);
  }

  await sql('run', 'UPDATE users SET employee_id = NULL WHERE id = 3');
  await expectMigrationFailure(/DMH Employee ID required for account 3/);
  await sql('run', 'UPDATE users SET employee_id = ? WHERE id = 3', ['legacy-staff']);
  await expectMigrationFailure(/Conflicting DMH Employee IDs for accounts 2 and 3/);
  await sql('run', 'UPDATE users SET employee_id = ? WHERE id = 3', ['  legacy-mediclaim_admin ']);
  await sql('exec', `CREATE TABLE admin_recovery (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), code_hash TEXT);
    CREATE INDEX idx_admin_recovery_sends ON admin_recovery(user_id);
    INSERT INTO admin_recovery VALUES ('legacy-otp', 1, 'fixture');`);
  await sql('run', 'ALTER TABLE users ADD COLUMN temporary_password_expires_at INTEGER');
  const hour = 60 * 60 * 1000;
  const oldExpiry = Date.now() - 6 * hour;
  const olderExpiry = oldExpiry - 24 * hour;
  await sql('run', 'UPDATE users SET temporary_password_expires_at = ? WHERE id = 2', [oldExpiry]);
  await sql('run', 'UPDATE users SET temporary_password_expires_at = ? WHERE id = 3', [olderExpiry]);
  await start();
  assert((await login('legacy-staff')).passwordSetupRequired);
  assert.equal((await login('legacy-mediclaim_admin', 401)).code, 'TEMPORARY_PASSWORD_EXPIRED');
  await stop();
  await start();
  const extended = await sql('all', 'SELECT temporary_password_expires_at FROM users WHERE id IN (2, 3) ORDER BY id');
  assert.deepEqual(extended.map(row => row.temporary_password_expires_at), [oldExpiry + 24 * hour, olderExpiry + 24 * hour]);
  await sql('run', 'UPDATE users SET temporary_password_expires_at = NULL WHERE id IN (2, 3)');

  const admin = await login(' legacy-admin ');
  const legacyStaff = await login('  legacy-staff  ');
  const legacyManager = await login('legacy-mediclaim_admin');
  await login('old-staff@example.invalid', 400);
  await login('old-mediclaim_admin@example.invalid', 400);
  const legacyEmailLogin = await http('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'admin', email: admin.user.email, password })
  });
  assert.equal(legacyEmailLogin.status, 400);
  assert.equal(admin.user.employeeId, 'LEGACY-ADMIN');
  assert.equal(admin.user.role, 'admin');
  assert.equal(legacyStaff.user.id, 2);
  assert.equal(legacyManager.user.id, 3);
  assert.deepEqual(await sql('all', 'SELECT id,role,email,password_hash,salt FROM users ORDER BY id'), originalAccounts);
  assert.deepEqual(await sql('all', 'PRAGMA foreign_key_check'), []);
  assert.deepEqual(await sql('all', "SELECT name FROM sqlite_master WHERE tbl_name='admin_recovery'"), []);
  assert.deepEqual(await sql('get', 'SELECT staff_user_id,staff_employee_id FROM messages WHERE id=5'),
    { staff_user_id: 2, staff_employee_id: 'historical-id' });
  assert.deepEqual(await sql('all', 'SELECT DISTINCT temporary_password_expires_at, session_version FROM users'),
    [{ temporary_password_expires_at: null, session_version: 0 }]);
  // Sessions in use before the release have no version claim. They remain valid until the account changes.
  const legacyExpiry = Date.now() + 60000;
  const jwt = 'e30.' + Buffer.from(JSON.stringify({ id: legacyStaff.user.id, email: legacyStaff.user.email, exp: legacyExpiry })).toString('base64url');
  const legacyToken = jwt + '.' + crypto.createHmac('sha256', key).update(jwt).digest('base64url');
  const cookieBody = [legacyStaff.user.id, legacyExpiry, crypto.randomBytes(16).toString('base64url')].join('.');
  const legacyCookie = 'dmh_media_session=' + cookieBody + '.' + crypto.createHmac('sha256', key).update('media-session:' + cookieBody).digest('base64url');
  assert.equal((await api({ token: legacyToken }, '/api/bootstrap')).status, 200);
  assert.equal((await http('/api/media/print-source/report.pdf', { headers: { Cookie: legacyCookie } })).status, 200);
  const registry = await api(admin, '/api/auth/users').then(res => res.json());
  assert.deepEqual(registry.users.map(user => user.role), ['admin', 'staff', 'mediclaim_admin']);
  assert.deepEqual(registry.users.find(user => user.role === 'admin'), admin.user);
  assert.deepEqual((await api(legacyManager, '/api/auth/users').then(res => res.json())).users.map(user => user.id), [legacyStaff.user.id]);
  const initial = await api(admin, '/api/bootstrap').then(res => res.json());
  assert.equal(initial.messages.length, files.length);
  assert.deepEqual(initial.config, { ...config, staffRegistry: [] });
  assert.equal(initial.liveMessaging, true);
  assert(!admin.user.permissions.includes('simulator'));

  const account = { name: 'Fixture Mediclaim', email: admin.user.email, employeeId: 'DMH-M01', role: 'mediclaim_admin' };
  const created = await readTemporaryPassword(await api(admin, '/api/auth/users', 'POST', account), 201);
  const manager = await activate(account.employeeId, created.temporaryPassword);
  const listPayload = await (await api(admin, '/api/auth/users')).text();
  assert(!listPayload.includes(created.temporaryPassword) && !listPayload.includes('temporaryPassword'));
  assert.equal((await api(manager, '/api/auth/users', 'POST', { ...account, email: 'manager-two@example.invalid' })).status, 403);
  assert.equal((await api(admin, '/api/auth/users', 'POST', { ...account, role: 'admin' })).status, 403);
  assert.equal((await api(manager, '/api/auth/users/' + admin.user.id, 'DELETE')).status, 403);
  assert.equal((await api(manager, '/api/auth/users/' + manager.user.id, 'DELETE')).status, 403);

  const resetPath = user => '/api/auth/users/' + user.id + '/reset-password';
  assert.equal((await api(manager, resetPath(admin.user), 'POST')).status, 403);
  assert.equal((await api(manager, resetPath(manager.user), 'POST')).status, 403);
  assert.equal((await api(admin, resetPath(admin.user), 'POST')).status, 403);
  assert.equal((await api(legacyStaff, resetPath(manager.user), 'POST')).status, 403);
  const legacyReset = await readTemporaryPassword(await api(admin, resetPath(legacyStaff.user), 'POST'), 200);
  assert.equal((await api({ token: legacyToken }, '/api/bootstrap')).status, 401);
  assert.equal((await http('/api/media/print-source/report.pdf', { headers: { Cookie: legacyCookie } })).status, 401);
  await activate(legacyStaff.user.employeeId, legacyReset.temporaryPassword);
  const managerReset = await readTemporaryPassword(await api(admin, resetPath(manager.user), 'POST'), 200);
  assert.equal((await api(manager, '/api/auth/users')).status, 401);
  // Expiry is checked both at the initial sign-in and when completing setup already in progress.
  assert((await login(account.employeeId, 200, managerReset.temporaryPassword)).passwordSetupRequired);
  await sql('run', 'UPDATE users SET temporary_password_expires_at = ? WHERE id = ?', [Date.now() - 1, manager.user.id]);
  assert.equal((await login(account.employeeId, 401, managerReset.temporaryPassword)).code, 'TEMPORARY_PASSWORD_EXPIRED');
  assert.equal((await login(account.employeeId, 401, managerReset.temporaryPassword, password)).code, 'TEMPORARY_PASSWORD_EXPIRED');
  const replacement = await readTemporaryPassword(await api(admin, resetPath(manager.user), 'POST'), 200);
  assert.notEqual(replacement.temporaryPassword, managerReset.temporaryPassword);
  await login(account.employeeId, 401, managerReset.temporaryPassword);
  const managerPassword = crypto.randomBytes(8).toString('hex');
  const activeManager = await activate(account.employeeId, replacement.temporaryPassword, managerPassword);

  const addStaff = { name: 'Fixture Staff', email: admin.user.email, employeeId: 'DMH-S01', role: 'staff' };
  assert.equal((await api(activeManager, '/api/auth/users', 'POST', { ...addStaff, employeeId: '' })).status, 400);
  const newStaff = await readTemporaryPassword(await api(activeManager, '/api/auth/users', 'POST', addStaff), 201);
  const racing = await Promise.all([1, 2].map(() => http('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId: addStaff.employeeId, password: newStaff.temporaryPassword, newPassword: password })
  })));
  assert.equal(racing.filter(response => response.ok).length, 1);
  assert([401, 409].includes(racing.find(response => !response.ok).status));
  const employee = await login(' dMh-s01 ');
  assert.equal(manager.user.id, 21);
  assert.equal(employee.user.email, activeManager.user.email);
  assert.equal(employee.user.email, admin.user.email);
  assert.notEqual(employee.user.id, activeManager.user.id);
  assert.equal(employee.user.role, 'staff');
  assert.equal(activeManager.user.role, 'mediclaim_admin');
  await login(account.employeeId, 401, password);
  await login(addStaff.employeeId, 401, managerPassword);
  await login(admin.user.employeeId, 401, managerPassword);
  assert.equal((await api(admin, '/api/auth/users', 'POST', { ...addStaff, employeeId: ' dmh-s01 ', email: 'duplicate@example.invalid' })).status, 409);
  assert.equal((await api(employee, '/api/auth/users')).status, 403);
  assert.equal((await api(employee, '/api/auth/users', 'POST', addStaff)).status, 403);
  assert.equal((await api(employee, '/api/auth/users/' + manager.user.id, 'DELETE')).status, 403);
  assert.equal((await api(admin, '/api/auth/users/' + admin.user.id, 'DELETE')).status, 403);
  assert.equal((await api(admin, '/api/automation/test/inbound_text', 'POST', {})).status, 403);

  assert.equal((await api(admin, '/api/conversations', 'POST', resolutionPatient)).status, 201);
  const resolutionUpdate = { status: 'Resolved', unreadCount: 0 };
  const resolve = async session => {
    const response = await api(session, resolutionPath, 'PATCH', resolutionUpdate);
    assert.equal(response.status, 200);
    return (await response.json()).resolution;
  };
  assert.equal((await api(employee, resolutionPath, 'PATCH', { ...resolutionUpdate, staffName: 'Forged' })).status, 403);
  const simultaneousResolutions = await Promise.all([resolve(employee), resolve(employee)]);
  assert.equal(simultaneousResolutions.filter(Boolean).length, 1);
  const firstResolution = simultaneousResolutions.find(Boolean);
  assert.equal(firstResolution.staffName, addStaff.name);
  assert.equal(firstResolution.staffEmployeeId, addStaff.employeeId);
  assert.equal(firstResolution.staffUserId, employee.user.id);
  assert.equal(firstResolution.name, resolutionPatient.name);
  assert.equal(firstResolution.phone, resolutionPatient.phone);
  assert(Number.isFinite(Date.parse(firstResolution.timestamp)));
  assert.equal(await resolve(activeManager), undefined);
  assert.equal((await api(employee, resolutionPath, 'PATCH', { status: 'Active' })).status, 200);
  const secondResolution = await resolve(activeManager);
  assert.notEqual(secondResolution.id, firstResolution.id);
  assert.equal(secondResolution.staffName, activeManager.user.name);
  assert.equal(secondResolution.staffEmployeeId, activeManager.user.employeeId);
  const resolveLogs = '/api/automation/logs?pipeline=conversation_resolved';
  assert.equal((await api(employee, resolveLogs)).status, 403);
  const logs = await api(admin, resolveLogs).then(res => res.json());
  assert.deepEqual(logs.map(event => event.responsePayload), [secondResolution, firstResolution]);

  const printPath = '/api/media/print-source/';
  assert.equal((await http(printPath + 'report.pdf')).status, 401);
  assert.equal((await api(employee, printPath + 'outbound.pdf')).status, 404);
  for (const filename of ['report.pdf', 'scan.png', 'notes.txt', 'letter.rtf']) {
    if (filename === 'letter.rtf' && process.env.DMH_SKIP_OFFICE_PRINT === '1') continue;
    const source = await http(printPath + filename, { headers: { Cookie: employee.cookie } });
    assert.equal(source.status, 200, filename);
    assert.match(source.headers.get('cache-control'), /private, no-store/);
    if (filename === 'report.pdf' || filename === 'letter.rtf') assert.match(await source.text(), /^%PDF-/);
  }

  const reply = await api(employee, '/api/conversations/reply', 'POST', {
    phone: targetPhone, text: 'Signed reply', handledBy: 'Forged author', staffEmployeeId: 'INVALID'
  });
  assert.equal(reply.status, 201);
  const message = (await reply.json()).message;
  assert.equal(message.handledBy, addStaff.name);
  assert.equal(message.staffUserId, employee.user.id);
  assert.equal(message.staffEmployeeId, addStaff.employeeId);
  const managerReply = await api(activeManager, '/api/conversations/reply', 'POST', { phone: targetPhone, text: 'Manager reply' });
  assert.equal(managerReply.status, 201);
  const managerMessage = (await managerReply.json()).message;
  assert.equal(managerMessage.staffUserId, activeManager.user.id);
  assert.equal(managerMessage.staffEmployeeId, account.employeeId);
  assert.equal(managerMessage.handledBy, account.name);

  async function connectEvents(session) {
    const stream = await api(session, '/api/events');
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    assert.match(Buffer.from((await reader.read()).value).toString(), /event: connected/);
    return reader;
  }
  async function assertRevoked(session) {
    assert.equal((await api(session, '/api/bootstrap')).status, 401);
    assert.equal((await api(session, '/api/events')).status, 401);
    assert.equal((await api(session, printPath + 'report.pdf')).status, 401);
    assert.equal((await http(printPath + 'report.pdf', { headers: { Cookie: session.cookie } })).status, 401);
  }
  const changedPassword = crypto.randomBytes(4).toString('hex');
  const beforeChange = await connectEvents(employee);
  assert.equal((await api(employee, '/api/auth/password', 'POST', { currentPassword: 'wrong', newPassword: changedPassword })).status, 400);
  assert.equal((await api(employee, '/api/auth/password', 'POST', { currentPassword: password, newPassword: changedPassword.slice(0, 7) })).status, 400);
  assert.equal((await api(employee, '/api/auth/password', 'POST', { currentPassword: password, newPassword: password })).status, 400);
  const changeResult = await api(employee, '/api/auth/password', 'POST', { currentPassword: password, newPassword: changedPassword });
  assert.equal(changeResult.status, 200);
  const changed = { ...(await changeResult.json()), cookie: changeResult.headers.get('set-cookie').split(';')[0] };
  assert.equal((await beforeChange.read()).done, true);
  await assertRevoked(employee);
  await login(addStaff.employeeId, 401);
  await login(addStaff.employeeId, 200, changedPassword);
  assert.equal((await api(changed, '/api/bootstrap')).status, 200);
  assert.equal((await http(printPath + 'report.pdf', { headers: { Cookie: changed.cookie } })).status, 200);

  const beforeReset = await connectEvents(changed);
  const reset = await readTemporaryPassword(await api(activeManager, resetPath(employee.user), 'POST'), 200);
  assert.notEqual(reset.temporaryPassword, newStaff.temporaryPassword);
  assert.equal((await beforeReset.read()).done, true);
  await assertRevoked(changed);
  await login(addStaff.employeeId, 401, changedPassword);
  const reactivated = await activate(addStaff.employeeId, reset.temporaryPassword);
  await assertRevoked(employee);
  await assertRevoked(changed);
  const beforeRemove = await connectEvents(reactivated);
  assert.equal((await api(activeManager, '/api/auth/users/' + employee.user.id, 'DELETE')).status, 200);
  assert.equal((await beforeRemove.read()).done, true);
  await login(addStaff.employeeId, 401);
  await assertRevoked(reactivated);
  const corrected = { ...addStaff, employeeId: ' dmh-s01 ', email: 'corrected@example.invalid' };
  const attempts = await Promise.all([admin, activeManager].map(session => api(session, '/api/auth/users', 'POST', corrected)));
  assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
  const restored = await readTemporaryPassword(attempts.find(response => response.ok), 201);
  assert.equal(restored.user.id, employee.user.id);
  assert.equal(restored.user.email, corrected.email);
  assert.notEqual(restored.temporaryPassword, reset.temporaryPassword);
  await login(addStaff.employeeId, 401);
  await login(addStaff.employeeId, 401, changedPassword);
  await login(addStaff.employeeId, 401, reset.temporaryPassword);
  const restoredPassword = crypto.randomBytes(8).toString('hex');
  const restoredSession = await activate(addStaff.employeeId, restored.temporaryPassword, restoredPassword);
  assert.equal(restoredSession.user.id, employee.user.id);
  await assertRevoked(reactivated);

  const otherManager = { ...account, employeeId: 'DMH-M02' };
  const removedManager = await readTemporaryPassword(await api(admin, '/api/auth/users', 'POST', otherManager), 201);
  assert.equal((await api(admin, '/api/auth/users/' + removedManager.user.id, 'DELETE')).status, 200);
  const downgrade = await api(activeManager, '/api/auth/users', 'POST', { ...otherManager, role: 'staff' });
  assert.equal(downgrade.status, 409);
  assert.match((await downgrade.json()).error, /original role/);
  const restoredManager = await readTemporaryPassword(await api(admin, '/api/auth/users', 'POST', otherManager), 201);
  assert.equal(restoredManager.user.id, removedManager.user.id);
  assert.equal(restoredManager.user.role, 'mediclaim_admin');
  await stop();
  await start();
  const afterRestart = await sql('get', 'SELECT temporary_password_expires_at FROM users WHERE id = ?', [restoredManager.user.id]);
  assert.equal(afterRestart.temporary_password_expires_at, restoredManager.expiresAt);
  const after = await api(admin, '/api/bootstrap').then(res => res.json());
  assert.deepEqual(after.resolutions, [secondResolution, firstResolution]);
  assert(!after.messages.some(item => item.phone === resolutionPatient.phone));
  assert.equal(after.messages.length, files.length + 2);
  const retained = after.messages.find(item => item.id === message.id);
  assert.equal(retained.handledBy, addStaff.name);
  assert.equal(retained.staffEmployeeId, addStaff.employeeId);
  assert.equal(retained.staffUserId, employee.user.id);
  assert.deepEqual(after.config, { ...config, staffRegistry: [] });
  assert.deepEqual((await api(activeManager, '/api/auth/users').then(res => res.json())).users.map(user => user.id), [legacyStaff.user.id, employee.user.id]);
  assert.equal((await login(addStaff.employeeId, 200, restoredPassword)).user.email, corrected.email);
  await assertRevoked(reactivated);
  await assertRevoked(changed);
  assert.equal((await api(activeManager, resolutionPath, 'PATCH', { status: 'Active' })).status, 200);
  await checkBrowser(admin, activeManager);
  console.log('Verified account lifecycle, reply and resolution attribution, deduplication, resolution history after restart, and protected printable attachments.');
} catch (error) {
  console.error(log);
  throw error;
} finally {
  await stop();
  await fs.rm(fixture, { recursive: true, force: true });
}
