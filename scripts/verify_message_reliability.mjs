import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import sqlite3 from 'sqlite3';

const project = fileURLToPath(new URL('../', import.meta.url));
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dmh-reliability-'));
const probe = net.createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const secret = 'test-app-secret';
const headers = {};
const email = 'reliability-admin@example.invalid';
const password = crypto.randomBytes(16).toString('hex');
const signingKey = crypto.randomBytes(32).toString('hex');
const dbPath = path.join(fixture, 'server/data/hospital.db');
let processHandle;
let childLog = '';

const preload = [
  "import fs from 'node:fs/promises';",
  "const realFetch = globalThis.fetch;",
  "const attempts = new Map();",
  "const count = (key) => { const n = (attempts.get(key) || 0) + 1; attempts.set(key, n); return n; };",
  "globalThis.fetch = async (input, options) => {",
  "  const url = new URL(input instanceof Request ? input.url : input);",
  "  if (url.origin === process.env.DMH_TEST_ORIGIN) return realFetch(input, options);",
  "  if (url.hostname === 'graph.facebook.com') {",
  "    if (url.pathname.endsWith('/messages')) {",
  "      const content = JSON.parse(options.body);",
  "      const text = content.text?.body || content.document?.caption || '';",
  "      await fs.appendFile('mock-sends.log', text + '\\n');",
  "      if (text === 'uncertain') throw new TypeError('Connection lost');",
  "      if (text === 'throttled' && count(text) === 1) return new Response('{}', {status:429,headers:{'retry-after':'0'}});",
  "      return Response.json({messages:[{id:'fixture-sent'}]});",
  "    }",
  "    if (url.pathname.endsWith('/media')) return Response.json({id:'fixture-upload'});",
  "    const id = url.pathname.split('/').at(-1);",
  "    if (id === 'retry-media' && count(id) === 1) return new Response('{}', {status:429});",
  "    if (id === 'invalid-media') return new Response('{}', {status:403});",
  "    return Response.json({url:'https://lookaside.fbsbx.com/'+id});",
  "  }",
  "  if (url.hostname === 'lookaside.fbsbx.com') {",
  "    if (process.env.DMH_TEST_HOLD === '1') {",
  "      await fs.appendFile('mock-held.log', url.pathname + '\\n');",
  "      return await new Promise(() => {});",
  "    }",
  "    return new Response(Buffer.from('%PDF-1.4\\nfixture-bytes'));",
  "  }",
  "  await fs.appendFile('unexpected-provider.log', url.hostname + '\\n');",
  "  throw new Error('This test cannot contact live providers');",
  "};"
].join('\n');

function sql(action, command, params = []) {
  return new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(dbPath, error => {
      if (error) return reject(error);
      connection[action](command, params, (problem, rows) => {
        connection.close(closeError => problem || closeError ? reject(problem || closeError) : resolve(rows));
      });
    });
  });
}

async function until(check, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await sleep(30);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for an expected durable state');
}

function call(route, options = {}) {
  return fetch(origin + route, { ...options, signal: AbortSignal.timeout(8000) });
}

async function start(hold = false) {
  const env = {
    ...process.env, DMH_LIVE_MESSAGING: '1', PORT: String(port), JWT_SECRET: signingKey,
    WHATSAPP_APP_SECRET: secret, WHATSAPP_TOKEN: 'fixture-wa-token',
    WHATSAPP_PHONE_NUMBER_ID: 'fixture-channel', WHATSAPP_WABA_ID: 'fixture-waba',
    WHATSAPP_VERIFY_TOKEN: 'fixture-verify', DMH_LISTEN_HOST: '127.0.0.1',
    DMH_TEST_HOLD: hold ? '1' : '0', DMH_TEST_ORIGIN: origin
  };
  for (const key of ['AZURE_CLIENT_ID','AZURE_CLIENT_SECRET','AZURE_TENANT_ID','MAILBOX_EMAIL']) delete env[key];
  processHandle = spawn(process.execPath, ['--import', './mock-provider.mjs', 'server/server.js'], {
    cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe']
  });
  for (const stream of [processHandle.stdout, processHandle.stderr]) {
    stream.on('data', chunk => { childLog = (childLog + chunk).slice(-12000); });
  }
  await until(() => call('/api/health').then(response => response.ok).catch(() => false));
}

async function stop(signal = 'SIGTERM') {
  if (!processHandle || processHandle.exitCode !== null || processHandle.signalCode) return;
  const exited = once(processHandle, 'exit');
  processHandle.kill(signal);
  await exited;
}

function message(id, from = '919123450067', mediaId) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return mediaId
    ? { id, from, timestamp, type:'document', document:{ id:mediaId, filename:'fixture.pdf', caption:id } }
    : { id, from, timestamp, type:'text', text:{body:id} };
}

function deliver(messages, valid = true, channel = 'fixture-channel') {
  const body = JSON.stringify({ object:'whatsapp_business_account', entry:[{ id:'fixture-waba', changes:[
    { field:'messages', value:{ metadata:{phone_number_id:channel}, messages } }
  ] }] });
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return call('/api/webhooks/whatsapp', {
    method:'POST', body, headers:{ 'Content-Type':'application/json', 'X-Hub-Signature-256': 'sha256=' + (valid ? signature : 'a'.repeat(64)) }
  });
}

function reply(key, text) {
  return call('/api/conversations/reply', {
    method:'POST', headers:{ ...headers, 'Content-Type':'application/json', 'Idempotency-Key':key },
    body:JSON.stringify({phone:'919123450067',text})
  });
}

const countRows = table => sql('get', 'SELECT COUNT(*) AS total FROM ' + table).then(row => row.total);

try {
  const originalData = path.join(project, 'server', 'data');
  await fs.cp(path.join(project,'server'), path.join(fixture,'server'), {
    recursive:true, filter:source => source !== originalData && !source.startsWith(originalData + path.sep)
  });
  await fs.copyFile(path.join(project,'package.json'), path.join(fixture,'package.json'));
  await fs.symlink(path.join(project,'node_modules'), path.join(fixture,'node_modules'), 'dir');
  await fs.writeFile(path.join(fixture,'mock-provider.mjs'), preload);
  await start(true);

  const salt = crypto.randomBytes(20).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
  const employeeId = 'FIX-ADMIN';
  await sql('run', 'INSERT INTO users (email,password_hash,salt,name,role,role_label,initials,created_at,employee_id) VALUES (?,?,?,?,?,?,?,?,?)',
    [email,hash,salt,'Fixture Admin','admin','Super Administrator','FA',new Date().toISOString(),employeeId]);
  const login = await call('/api/auth/login', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({employeeId,password})
  });
  assert.equal(login.status,200);
  headers.Authorization = 'Bearer ' + (await login.json()).token;
  const outlook = await call('/api/integrations/outlook/status', {headers}).then(response => response.json());
  assert.equal(outlook.connected,false);
  assert.equal(outlook.mailbox,'');
  assert.equal((await deliver([message('invalid-signature')], false)).status,403);
  assert.equal((await deliver([message('other-channel')], true, 'other-channel')).status,200);
  assert.equal(await countRows('whatsapp_inbox'),0);

  const interrupted = [message('before-crash','919123450067','hold-media'),message('after-media'),message('independent','919123450068')];
  assert.equal((await deliver(interrupted)).status,200);
  assert.equal(await countRows('whatsapp_inbox'),3,'HTTP 200 followed a committed batch');
  await until(() => fs.access(path.join(fixture,'mock-held.log'),constants.R_OK).then(() => true).catch(() => false));
  await until(() => sql('get','SELECT * FROM messages WHERE message_text = ?',['independent']));
  assert.equal(await sql('get','SELECT * FROM messages WHERE message_text = ?',['after-media']),undefined);
  await stop('SIGKILL');
  await start();
  assert.equal((await deliver(interrupted)).status,200);
  await until(async () => await countRows('messages') === 3);
  assert.equal(await countRows('media'),1);
  const ordered = await sql('all','SELECT message_text FROM messages WHERE phone = ? ORDER BY id',['919123450067']);
  assert.deepEqual(ordered.map(row => row.message_text),['before-crash','after-media']);
  const archived = await sql('get','SELECT filename FROM media');
  const media = await call('/api/media/view/' + encodeURIComponent(archived.filename), {headers});
  assert.equal(media.status,200);
  assert.match(await media.text(),/^%PDF-1\.4/);

  assert.equal((await deliver([message('retry-caption','919123450069','retry-media'),message('unavailable-caption','919123450070','invalid-media')])).status,200);
  await until(() => sql('get','SELECT seq FROM whatsapp_inbox WHERE media_attempts = 1'));
  await until(async () => await countRows('messages') === 5);
  assert.equal(await countRows('media'),2);
  assert.equal((await sql('get','SELECT last_error FROM whatsapp_inbox WHERE provider_id = ?',['unavailable-caption'])).last_error,'META_MEDIA_HTTP_403');

  const writer = new sqlite3.Database(dbPath);
  const writerExec = statement => new Promise((resolve, reject) => {
    writer.exec(statement, error => error ? reject(error) : resolve());
  });
  await writerExec('BEGIN IMMEDIATE');
  try {
    assert.equal((await deliver([message('busy-disk')])).status, 503);
    assert.equal(await sql('get','SELECT seq FROM whatsapp_inbox WHERE provider_id = ?',['busy-disk']),undefined);
  } finally {
    await writerExec('ROLLBACK');
    await new Promise((resolve,reject) => writer.close(error => error ? reject(error) : resolve()));
  }
  assert.equal((await deliver([message('busy-disk')])).status,200);
  await until(async () => await countRows('messages') === 6);

  const initial = await countRows('messages');
  const memoryMb = () => Math.round(Number(execFileSync('ps',['-o','rss=','-p',String(processHandle.pid)])) / 1024);
  const rssBeforeMb = memoryMb();
  const batchSize = 20;
  const requestCount = 30;
  const times = [];
  const started = performance.now();
  for (let start = 0; start < requestCount; start += 10) {
    await Promise.all(Array.from({length:10}, async (_, i) => {
      const requestId = start+i;
      const batch = Array.from({length:batchSize},(_, n) => message('burst-'+requestId+'-'+n, '91912345'+String(100+((n+requestId)%30))));
      const sent = performance.now();
      const response = await deliver(batch);
      times.push(performance.now()-sent);
      assert.equal(response.status,200);
    }));
  }
  const intakeMs = performance.now() - started;
  const total = requestCount * batchSize;
  await until(async () => await countRows('messages') === initial + total);
  const drainMs = performance.now() - started;
  const rssAfterMb = memoryMb();
  const status = await call('/api/automation/status',{headers}).then(response => response.json());
  assert.equal(status.inboundQueue.pending,0);
  const bootstrap = await call('/api/bootstrap',{headers}).then(response => response.json());
  assert.equal(bootstrap.messages.length,initial+total);
  const exportResponse = await call('/api/database/export-sqlite', {headers});
  assert.equal(exportResponse.status, 200);
  const exportedPath = path.join(fixture, 'exported.sqlite');
  await fs.writeFile(exportedPath, Buffer.from(await exportResponse.arrayBuffer()));
  const exportDb = new sqlite3.Database(exportedPath, sqlite3.OPEN_READONLY);
  const verifiedExport = await new Promise((resolve, reject) => {
    exportDb.get('SELECT COUNT(*) AS count FROM messages', (error, row) => error ? reject(error) : resolve(row));
  });
  assert.equal(verifiedExport.count, initial + total);
  await new Promise((resolve, reject) => exportDb.close(error => error ? reject(error) : resolve()));

  const successful = crypto.randomUUID();
  assert.equal((await reply(successful,'throttled')).status,201);
  assert.equal((await reply(successful,'throttled')).status,201);
  assert.equal((await reply(successful,'different text')).status,409);
  const uncertain = crypto.randomUUID();
  assert.equal((await reply(uncertain,'uncertain')).status,409);
  assert.equal((await reply(uncertain,'uncertain')).status,409);
  const file = new FormData();
  file.set('phone','919123450067');
  file.set('text','outbound fixture');
  file.set('file',new Blob(['%PDF-1.4\noutbound'], {type:'application/pdf'}),'outbound.pdf');
  assert.equal((await call('/api/conversations/reply',{method:'POST',body:file,headers:{...headers,'Idempotency-Key':crypto.randomUUID()}})).status,201);

  await stop();
  await start();
  assert.equal((await reply(successful,'throttled')).status,201);
  assert.equal((await reply(uncertain,'uncertain')).status,409);
  const sends = (await fs.readFile(path.join(fixture,'mock-sends.log'),'utf8')).trim().split('\n');
  assert.deepEqual(sends,['throttled','throttled','uncertain','outbound fixture']);
  assert.equal((await sql('get','PRAGMA quick_check')).quick_check,'ok');
  const store = JSON.parse(await fs.readFile(path.join(fixture,'server/data/store.json'),'utf8'));
  assert.deepEqual(Object.keys(store),['config']);
  assert.equal(await fs.access(path.join(fixture,'unexpected-provider.log')).then(() => true).catch(() => false), false);
  times.sort((a,b)=>a-b);
  console.log('Verified provider isolation, durable webhook acknowledgement and restart replay, per-sender order, attachment streaming and retry, bulk ingest, dashboard reads, and reply idempotency.');
  console.log(JSON.stringify({messages:total,requests:requestCount,concurrentRequests:10,
    acknowledgementP95Ms:Math.round(times[Math.ceil(times.length*0.95)-1]),intakeMs:Math.round(intakeMs),
    drainMs:Math.round(drainMs),rssBeforeMb,rssAfterMb}));
} catch (error) {
  console.error(childLog);
  throw error;
} finally {
  await stop();
  await fs.rm(fixture,{recursive:true,force:true});
}
