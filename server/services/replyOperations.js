import crypto from 'node:crypto';
import { db } from '../db/database.js';

export async function reserveReply(userId, key, draft, file, legacyDraft) {
  const serialized = JSON.stringify(draft);
  const fingerprintFor = value => {
    const hash = crypto.createHash('sha256').update(value);
    if (file) hash.update(file);
    return hash.digest('hex');
  };
  const fingerprint = fingerprintFor(serialized);
  const result = await db.run(`
    INSERT INTO whatsapp_replies (user_id, operation_key, fingerprint, state, draft, updated_at)
    VALUES (?, ?, ?, 'sending', ?, ?) ON CONFLICT(user_id, operation_key) DO NOTHING
  `, [userId, key, fingerprint, serialized, Date.now()]);
  if (result.changes) return { state: 'reserved' };
  const previous = await db.get('SELECT * FROM whatsapp_replies WHERE user_id = ? AND operation_key = ?', [userId, key]);
  const matches = previous.fingerprint === fingerprint
    || (legacyDraft && previous.fingerprint === fingerprintFor(JSON.stringify(legacyDraft)));
  return matches ? previous : { state: 'conflict' };
}

export function recordReplyResult(userId, key, state, { providerId = null, messageId = null } = {}, connection = db) {
  return connection.run(`
    UPDATE whatsapp_replies
    SET state = ?, provider_id = ?, local_message_id = ?,
      draft = CASE WHEN ? = 'uncertain' THEN draft ELSE NULL END, updated_at = ?
    WHERE user_id = ? AND operation_key = ? AND state = 'sending'
  `, [state, providerId, messageId, state, Date.now(), userId, key]);
}
