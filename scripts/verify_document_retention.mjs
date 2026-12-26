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

const project = fileURLToPath(new URL('../', import.meta.url));
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dmh-retention-test-'));
const data = path.join(fixture, 'server/data');
const archive = path.join(data, 'media_archive');
const dbFile = path.join(data, 'hospital.db');
const email = 'retention-admin@example.invalid';
const password = crypto.randomBytes(16).toString('hex');
const phone = '919000001234';
const now = Date.now();
const cutoff = now - 15 * 24 * 60 * 60 * 1000;
const older = new Date(cutoff - 10000).toISOString();
const boundary = new Date(cutoff).toISOString();
const fresh = new Date(cutoff + 10000).toISOString();
const pdf = '%PDF-1.4\nIsolated fixture';
let server;
let log = '';

function sql(method, statement, params = []) {
  return new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(dbFile);
    const done = (error, rows) => connection.close(() => error ? reject(error) : resolve(rows));
    if (method === 'exec') connection.exec(statement, done);
    else connection[method](statement, params, done);
  });
}

const listener = net.createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = 'http://127.0.0.1:' + port;

function request(route, options = {}) {
  return fetch(origin + route, { signal: AbortSignal.timeout(8000), ...options });
}

async function until(check) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await check().catch(() => null);
    if (result) return result;
    await sleep(50);
  }
  throw new Error('Timed out waiting for the isolated retention worker');
}

try {
  await fs.cp(path.join(project, 'server'), path.join(fixture, 'server'), {
    recursive: true, filter: source => source !== path.join(project, 'server/data')
  });
  await fs.copyFile(path.join(project, 'package.json'), path.join(fixture, 'package.json'));
  await fs.symlink(path.join(project, 'node_modules'), path.join(fixture, 'node_modules'), 'dir');
  await fs.symlink(path.join(project, 'dist'), path.join(fixture, 'dist'), 'dir');
  await fs.mkdir(archive, { recursive: true });
  await fs.mkdir(path.join(fixture, 'bin'));
  await fs.writeFile(path.join(fixture, 'bin/du'), '#!/bin/sh\nprintf "43945313\\t/isolated/project\\n"\n', { mode: 0o700 });
  await fs.writeFile(path.join(fixture, 'test-clock.mjs'), `
    Date.now = () => ${now};
    const interval = globalThis.setInterval;
    globalThis.setInterval = (callback, milliseconds, ...args) =>
      interval(callback, milliseconds === 3600000 ? 1000 : milliseconds, ...args);
  `);
  await sql('exec', await fs.readFile(path.join(fixture, 'server/db/schema.sql'), 'utf8'));
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  const employeeId = 'FIX-ADMIN';
  await sql('run', 'INSERT INTO users (email,password_hash,salt,name,role,role_label,initials,created_at,employee_id) VALUES (?,?,?,?,?,?,?,?,?)',
    [email, hash, salt, 'Fixture Admin', 'admin', 'Administrator', 'FA', fresh, employeeId]);
  await sql('run', 'INSERT INTO conversations (phone,name,last_inbound,status) VALUES (?,?,?,?)',
    [phone, 'Retention Fixture Patient', fresh, 'Active']);

  const items = [
    ['old.pdf', 'document', older, 'Inbound'],
    ['sent.docx', 'document', older, 'Outbound'],
    ['boundary.pdf', 'document', boundary, 'Inbound'],
    ['recent.pdf', 'document', fresh, 'Inbound'],
    ['archived-recently.pdf', 'document', older, 'Inbound'],
    ['shared.pdf', 'document', older, 'Inbound'],
    ['photo.jpg', 'image', older, 'Inbound'],
    ['../outside.pdf', 'document', older, 'Inbound']
  ];
  for (const [index, [filename, type, timestamp, direction]] of items.entries()) {
    const file = path.join(archive, filename);
    await fs.writeFile(file, pdf);
    const fileDate = new Date(filename === 'archived-recently.pdf' ? fresh : older);
    await fs.utimes(file, fileDate, fileDate);
    await sql('run', 'INSERT INTO media (id,phone,name,direction,timestamp,media_type,filename,mime_type) VALUES (?,?,?,?,?,?,?,?)',
      [index + 1, phone, 'Retention Fixture Patient', direction, timestamp, type, filename, 'application/pdf']);
    await sql('run', 'INSERT INTO messages (id,phone,name,direction,timestamp,message_text,media_type,media_filename) VALUES (?,?,?,?,?,?,?,?)',
      [index + 1, phone, 'Retention Fixture Patient', direction, timestamp, 'Fixture note', type, filename]);
  }
  await sql('run', 'INSERT INTO messages (id,phone,direction,timestamp,media_type,media_filename) VALUES (999,?,?,?,?,?)',
    [phone, 'Outbound', fresh, 'document', 'shared.pdf']);
  // Simulate a restart between marking a document expired and removing it.
  await fs.writeFile(path.join(archive, 'interrupted.pdf'), pdf);
  await fs.utimes(path.join(archive, 'interrupted.pdf'), new Date(older), new Date(older));
  await sql('run', 'INSERT INTO expired_documents (filename,expired_at) VALUES (?,?)', ['interrupted.pdf', now - 1000]);
  await fs.writeFile(path.join(archive, 'uncommitted.pdf'), pdf);
  await fs.utimes(path.join(archive, 'uncommitted.pdf'), new Date(older), new Date(older));

  server = spawn(process.execPath, ['--import', './test-clock.mjs', 'server/server.js'], {
    cwd: fixture,
    env: {
      ...process.env, DMH_LIVE_MESSAGING: '0', PORT: String(port),
      PATH: path.join(fixture, 'bin') + path.delimiter + process.env.PATH
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-10000); });
  await until(async () => (await request('/api/health')).ok);
  const login = await request('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employeeId, password })
  });
  assert.equal(login.status, 200);
  const session = await login.json();
  const headers = { Authorization: 'Bearer ' + session.token };

  await until(async () => (await sql('get', 'SELECT COUNT(*) AS count FROM expired_documents WHERE removed_at IS NOT NULL')).count === 3);
  const bootstrap = await (await request('/api/bootstrap', { headers })).json();
  assert.equal(bootstrap.messages.length, items.length + 1);
  assert.equal(bootstrap.media.length, items.length);
  assert.deepEqual(new Set(bootstrap.expiredDocuments), new Set(['old.pdf', 'sent.docx', 'interrupted.pdf']));
  for (const endpoint of ['view', 'download', 'print-source']) {
    assert.equal((await request('/api/media/' + endpoint + '/old.pdf')).status, 401);
    const expired = await request('/api/media/' + endpoint + '/old.pdf', { headers });
    assert.equal(expired.status, 410);
    assert.equal((await expired.json()).code, 'ATTACHMENT_EXPIRED');
  }
  for (const name of ['boundary.pdf', 'recent.pdf', 'archived-recently.pdf', 'shared.pdf', 'photo.jpg', 'uncommitted.pdf']) {
    assert.equal(await fs.readFile(path.join(archive, name), 'utf8'), pdf);
  }
  for (const name of ['old.pdf', 'sent.docx', 'interrupted.pdf']) {
    await assert.rejects(fs.access(path.join(archive, name)), { code: 'ENOENT' });
  }
  assert.equal(await fs.readFile(path.join(data, 'outside.pdf'), 'utf8'), pdf);
  assert.equal((await request('/api/media/print-source/recent.pdf', { headers })).status, 200);
  const status = await (await request('/api/automation/status', { headers })).json();
  assert(status.storage.alert && status.storage.usedBytes >= 45000000000);
  assert.equal(status.storage.alertThresholdBytes, 45000000000);
  assert(log.includes('reached the 45 GB alert threshold'));

  const testNames = spawn(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { db } from './server/db/database.js';
    import { archiveBuffer } from './server/services/attachmentArchive.js';
    import { projectStorageStatus } from './server/services/storageMaintenance.js';
    await db.ready();
    assert.equal(projectStorageStatus(44999999999).alert, false);
    assert.equal(projectStorageStatus(45000000000).alert, true);
    assert.equal((await archiveBuffer('fixture:reused-name', 'old.pdf', Buffer.from('new'))).filename, 'old(1).pdf');
  `], { cwd: fixture, stdio: ['ignore', 'inherit', 'inherit'] });
  assert.equal((await once(testNames, 'exit'))[0], 0);

  if (process.env.DMH_PLAYWRIGHT_MODULE) {
    const { chromium } = createRequire(import.meta.url)(process.env.DMH_PLAYWRIGHT_MODULE);
    const browser = await chromium.launch({ executablePath: process.env.DMH_CHROME_BINARY });
    try {
      const context = await browser.newContext();
      await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      const page = await context.newPage();
      await page.addInitScript(({ token, user }) => {
        localStorage.setItem('dmh_auth_token', token);
        localStorage.setItem('dmh_auth_user', JSON.stringify(user));
      }, session);
      await page.goto(origin);
      await page.getByRole('alert').filter({ hasText: 'Project storage has reached 45 GB.' }).waitFor();
      await page.getByRole('button', { name: /^Conversations/ }).first().click();
      await page.locator('.conv-item').filter({ hasText: 'Retention Fixture Patient' }).click();
      await page.getByText('old.pdf · Attachment expired', { exact: true }).waitFor();
      await page.getByRole('button', { name: /^Files & Attachments/ }).first().click();
      await page.getByRole('row').filter({ hasText: 'old.pdf' }).getByText('Attachment expired', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Visual Gallery' }).click();
      await page.locator('.dmh-card').filter({ hasText: 'old.pdf' }).getByText('Attachment expired', { exact: true }).waitFor();
    } finally {
      await browser.close();
    }
  }
  console.log('Verified 15-day document expiry, retained history, media and upload safety, interrupted deletion recovery, and the exact 45 GB alert.');
} catch (error) {
  console.error(log);
  throw error;
} finally {
  if (server?.exitCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
  await fs.rm(fixture, { recursive: true, force: true, maxRetries: 5 });
}
