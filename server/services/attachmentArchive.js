import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db } from '../db/database.js';

export const mediaDirectory = fileURLToPath(new URL('../data/media_archive/', import.meta.url));
const stagingDirectory = fileURLToPath(new URL('../data/media_staging/', import.meta.url));

export function attachmentName(original, extension = '') {
  const basename = path.posix.basename(path.win32.basename(original || ''))
    .replace(/[\x00-\x1f\x7f]/g, '').trim().replace(/^\.+/, '');
  const originalExtension = path.extname(basename);
  const suffix = Buffer.byteLength(originalExtension) <= 40 ? originalExtension || extension : extension;
  let name = basename.slice(0, originalExtension ? -originalExtension.length : undefined) || 'WhatsApp attachment';
  while (Buffer.byteLength(name) + Buffer.byteLength(suffix) > 220) name = Array.from(name).slice(0, -1).join('');
  return name + suffix;
}

export async function stagePath(key = randomUUID()) {
  await fs.mkdir(mediaDirectory, { recursive: true });
  await fs.mkdir(stagingDirectory, { recursive: true, mode: 0o700 });
  return path.join(stagingDirectory, key + '.part');
}

export async function findArchivedAttachment(operation) {
  const row = await db.get(`
    SELECT filename FROM attachment_names AS names
    WHERE operation_key = ? AND NOT EXISTS (SELECT 1 FROM expired_documents WHERE filename = names.filename)
  `, [operation]);
  if (!row) return null;
  const filePath = path.join(mediaDirectory, row.filename);
  const file = await fs.stat(filePath).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return file?.isFile() ? { filename: row.filename, filePath, size: file.size } : null;
}

export async function publishAttachment(operation, name, staged) {
  const file = await fs.open(staged, 'r+');
  try {
    await file.sync();
  } finally {
    await file.close();
  }

  const filename = await db.transaction(async tx => {
    const existing = await tx.get('SELECT filename FROM attachment_names WHERE operation_key = ?', [operation]);
    if (existing) {
      if (await tx.get('SELECT 1 FROM expired_documents WHERE filename = ?', [existing.filename])) {
        throw Object.assign(new Error('Archived document expired'), { code: 'ARCHIVE_EXPIRED' });
      }
      return existing.filename;
    }

    const extension = path.extname(name);
    const stem = path.basename(name, extension);
    for (let number = 0; ; number++) {
      const candidate = number ? stem + '(' + number + ')' + extension : name;
      if (await fs.lstat(path.join(mediaDirectory, candidate)).then(() => true, error => {
        if (error.code === 'ENOENT') return false;
        throw error;
      })) continue;
      const reservation = await tx.run(`INSERT INTO attachment_names (operation_key, filename)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM expired_documents WHERE filename = ? COLLATE NOCASE)
        ON CONFLICT(filename) DO NOTHING`, [operation, candidate, candidate]);
      if (reservation.changes) return candidate;
    }
  });

  const filePath = path.join(mediaDirectory, filename);
  // Publish the complete file without ever replacing an existing path.
  await fs.link(staged, filePath);
  const directory = await fs.open(mediaDirectory, 'r');
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
  return { filename, filePath };
}

export async function archiveBuffer(operation, filename, buffer) {
  const staged = await stagePath();
  try {
    await fs.writeFile(staged, buffer, { flag: 'wx', mode: 0o600 });
    return await publishAttachment(operation, filename, staged);
  } finally {
    await fs.unlink(staged).catch(() => {});
  }
}

export async function discardAttachment(operation, filePath) {
  await fs.unlink(filePath);
  await db.run('DELETE FROM attachment_names WHERE operation_key = ?', [operation]);
}
