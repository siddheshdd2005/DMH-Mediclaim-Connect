import { db } from '../db/database.js';

const WORKER_LIMIT = 4;
const MEDIA_LIMIT = 2;
const IDLE_POLL_MS = 1000;
const MEDIA_RETRY_DELAYS = [2000, 10000, 30000];

export class WhatsAppInbox {
  active = new Map();
  running = false;
  closed = true;
  timer = null;
  nextErrorLogAt = 0;

  constructor(processMessage) {
    this.processMessage = processMessage;
  }

  async enqueue(channel, messages, receivedAt) {
    if (messages.length === 0) return;
    await db.transaction(async tx => {
      // Chunk the parameters for SQLite builds with a lower variable limit.
      for (let offset = 0; offset < messages.length; offset += 100) {
        const batch = messages.slice(offset, offset + 100);
        await tx.run(`
          INSERT INTO whatsapp_inbox (channel_id, provider_id, phone, payload, has_media, received_at, available_at)
          VALUES ${batch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}
          ON CONFLICT (channel_id, provider_id) DO NOTHING
        `, batch.flatMap(message => [
          channel, message.id, message.phoneKey, JSON.stringify(message), message.mediaId ? 1 : 0,
          receivedAt, receivedAt
        ]));
      }
    });
    this.wake();
  }

  async retryMedia(job, result) {
    const delay = MEDIA_RETRY_DELAYS[job.media_attempts];
    if (!result.retryable || delay === undefined) return false;
    await db.run(`UPDATE whatsapp_inbox
      SET media_attempts = media_attempts + 1, available_at = ?, last_error = ?
      WHERE seq = ? AND payload IS NOT NULL`, [
      Date.now() + Math.max(delay, result.retryAfterMs || 0), result.code, job.seq
    ]);
    return true;
  }

  async status() {
    const row = await db.get(`
      SELECT COUNT(*) AS pending, MIN(received_at) AS oldest
      FROM whatsapp_inbox WHERE payload IS NOT NULL
    `);
    return {
      pending: row.pending,
      oldestSeconds: row.oldest === null ? 0 : Math.max(0, Math.floor((Date.now() - row.oldest) / 1000)),
      active: this.active.size
    };
  }

  start() {
    this.closed = false;
    this.wake();
  }

  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    this.timer = null;
  }

  wake() {
    this.schedule(0);
  }

  schedule(delay) {
    if (this.closed || this.running) return;
    if (this.timer && delay > 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.pump();
    }, delay);
    this.timer.unref();
  }

  async readyJobs(hasMedia, limit) {
    if (!limit) return [];
    const phones = [...this.active.keys()];
    const excludeActive = phones.length ? `AND job.phone NOT IN (${phones.map(() => '?').join(', ')})` : '';
    return db.all(`
      SELECT job.seq, job.channel_id, job.phone, job.payload, job.has_media, job.received_at, job.media_attempts
      FROM whatsapp_inbox AS job
      WHERE job.payload IS NOT NULL AND job.has_media = ? AND job.available_at <= ?
        ${excludeActive}
        AND NOT EXISTS (
          SELECT 1 FROM whatsapp_inbox AS older
          WHERE older.phone = job.phone AND older.seq < job.seq AND older.payload IS NOT NULL
        )
      ORDER BY job.available_at, job.seq
      LIMIT ?
    `, [hasMedia, Date.now(), ...phones, limit]);
  }

  async pump() {
    if (this.closed || this.running) return;
    this.running = true;
    try {
      const busyMedia = [...this.active.values()].filter(Boolean).length;
      const mediaJobs = await this.readyJobs(1, Math.min(MEDIA_LIMIT - busyMedia, WORKER_LIMIT - this.active.size));
      for (const job of mediaJobs) this.launch(job);
      const textJobs = await this.readyJobs(0, WORKER_LIMIT - this.active.size);
      for (const job of textJobs) this.launch(job);
    } catch (error) {
      this.reportError(error);
    } finally {
      this.running = false;
      this.schedule(IDLE_POLL_MS);
    }
  }

  launch(job) {
    if (this.closed) return;
    this.active.set(job.phone, job.has_media);
    this.processMessage(job).then(() => {
      this.active.delete(job.phone);
      this.wake();
    }, error => {
      this.reportError(error, job.seq);
      // Back off locally even when SQLite is too busy to save a retry time.
      const timer = setTimeout(() => {
        this.active.delete(job.phone);
        this.wake();
      }, IDLE_POLL_MS);
      timer.unref();
    });
  }

  reportError(error, jobId) {
    const now = Date.now();
    if (now < this.nextErrorLogAt) return;
    this.nextErrorLogAt = now + 5000;
    console.warn('WhatsApp inbox processing delayed', { code: error.code || 'PROCESSING_ERROR', jobId });
  }
}
