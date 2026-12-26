import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { db } from '../db/database.js';
import { mediaDirectory } from './attachmentArchive.js';

const day = 24 * 60 * 60 * 1000;
export const retentionDays = 15;
const retentionInterval = 60 * 60 * 1000;
const storageInterval = 5 * 60 * 1000;
const projectDirectory = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);
const storageAlertBytes = 45_000_000_000;

function validArchiveName(name) {
  return Boolean(name && name !== '.' && name !== '..' && !/[\\/\x00-\x1f\x7f]/.test(name));
}

async function archiveInfo(name) {
  return fs.lstat(path.join(mediaDirectory, name)).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

export async function listExpiredDocuments() {
  return (await db.all('SELECT filename FROM expired_documents')).map(row => row.filename);
}

export async function isExpiredDocument(filename) {
  return Boolean(await db.get('SELECT 1 FROM expired_documents WHERE filename = ?', [filename]));
}

export async function expireDocuments(now = Date.now(), notify = () => {}) {
  const cutoff = now - retentionDays * day;
  const candidates = await db.all(`
    WITH refs(filename, timestamp, media_type) AS (
      SELECT filename, timestamp, media_type FROM media
      UNION ALL
      SELECT media_filename, timestamp, media_type FROM messages
    )
    SELECT filename FROM refs
    WHERE filename <> '' AND NOT EXISTS (
      SELECT 1 FROM expired_documents AS expired WHERE expired.filename = refs.filename
    )
    GROUP BY filename
    HAVING MIN(CASE WHEN lower(media_type) = 'document' THEN 1 ELSE 0 END) = 1
      AND COUNT(julianday(timestamp)) = COUNT(*)
      AND MAX(julianday(timestamp)) < julianday(?)
  `, [new Date(cutoff).toISOString()]);
  const newlyExpired = [];
  for (const { filename } of candidates) {
    if (!validArchiveName(filename)) continue;
    const info = await archiveInfo(filename);
    // Use the local file's modification time as a second check for delayed deliveries.
    if (info && (!info.isFile() || info.mtimeMs >= cutoff)) continue;
    const result = await db.run(`
      INSERT INTO expired_documents (filename, expired_at) VALUES (?, ?)
      ON CONFLICT(filename) DO NOTHING
    `, [filename, now]);
    if (result.changes) newlyExpired.push(filename);
  }
  if (newlyExpired.length) notify(newlyExpired);

  // Persist expiration before unlinking so a restart can finish interrupted cleanup.
  const pending = await db.all('SELECT filename FROM expired_documents WHERE removed_at IS NULL');
  let removed = 0;
  const completed = [];
  for (const { filename } of pending) {
    if (!validArchiveName(filename)) continue;
    try {
      const info = await archiveInfo(filename);
      if (info && (!info.isFile() || info.mtimeMs >= cutoff)) continue;
      if (info) {
        await fs.unlink(path.join(mediaDirectory, filename));
        removed++;
      }
      completed.push(filename);
    } catch (error) {
      console.warn('Could not remove an expired document', { code: error.code || 'STORAGE_ERROR' });
    }
  }
  if (completed.length) {
    const directory = await fs.open(mediaDirectory, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
    await db.transaction(async tx => {
      for (const filename of completed) {
        await tx.run('UPDATE expired_documents SET removed_at = ? WHERE filename = ?', [now, filename]);
      }
    });
  }
  return { expired: newlyExpired.length, removed };
}

export function projectStorageStatus(usedBytes) {
  return {
    usedBytes,
    alertThresholdBytes: storageAlertBytes,
    alert: usedBytes !== null && usedBytes >= storageAlertBytes
  };
}

let storage = projectStorageStatus(null);
let checkedAt = 0;
let checking;
export function getProjectStorageStatus() {
  if (checking) return checking;
  if (checkedAt && Date.now() - checkedAt < storageInterval) return Promise.resolve(storage);
  checking = (async () => {
    try {
      // Report this installation's allocated blocks rather than other projects on the volume.
      const { stdout } = await run('du', ['-skx', projectDirectory], { timeout: 8000, maxBuffer: 4096 });
      const bytes = Number(stdout.trim().split(/\s+/, 1)[0]) * 1024;
      if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('Unusable disk usage');
      const next = projectStorageStatus(bytes);
      if (next.alert && !storage.alert) {
        console.warn('DMH project storage reached the 45 GB alert threshold', { usedBytes: bytes });
      }
      storage = next;
    } catch {
      storage = projectStorageStatus(null);
    } finally {
      checkedAt = Date.now();
      checking = undefined;
    }
    return storage;
  })();
  return checking;
}

export function startStorageMaintenance(notify) {
  let sweep;
  const cleanup = setInterval(() => {
    if (sweep) return;
    sweep = expireDocuments(Date.now(), notify).catch(error => {
      console.warn('Document retention check failed', { code: error.code || 'STORAGE_ERROR' });
    }).finally(() => { sweep = undefined; });
  }, retentionInterval);
  void getProjectStorageStatus();
  const check = setInterval(getProjectStorageStatus, storageInterval);
  cleanup.unref();
  check.unref();
  return () => {
    clearInterval(cleanup);
    clearInterval(check);
    return sweep;
  };
}
