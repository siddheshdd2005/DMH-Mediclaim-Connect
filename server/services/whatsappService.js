import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dataStore } from '../dataStore.js';
import { liveMessagingEnabled } from '../runtimeMode.js';
import { auditLogger } from './auditLogger.js';
import { authService } from './authService.js';
import { attachmentName, findArchivedAttachment, publishAttachment, stagePath } from './attachmentArchive.js';
import { docxMimeType } from '../whatsappReplyMedia.js';

const mediaExtensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'application/pdf': '.pdf',
  [docxMimeType]: '.docx'
};

function mediaExtension(mimeType) {
  return mediaExtensions[mimeType.split(';')[0].toLowerCase()] || '';
}

const MAX_INBOUND_MEDIA_BYTES = 100 * 1024 * 1024;
const MEDIA_TIMEOUT_MS = 45000;
const SEND_TIMEOUT_MS = 18000;

function mediaResponseError(response) {
  const value = response.headers.get('retry-after');
  const milliseconds = Number(value) * 1000;
  const retryAfterMs = value
    ? Math.min(24 * 60 * 60 * 1000, Math.max(0, Number.isFinite(milliseconds) ? milliseconds : Date.parse(value) - Date.now()))
    : 0;
  return {
    success: false,
    code: `META_MEDIA_HTTP_${response.status}`,
    retryable: [404, 408, 425, 429].includes(response.status) || response.status >= 500,
    retryAfterMs: Number.isFinite(retryAfterMs) ? retryAfterMs : 0
  };
}

class WhatsAppService {
  constructor() {
    this.defaultVerifyToken = process.env.WHATSAPP_VERIFY_TOKEN || 'dmh_hospital_secure_token_2026';
    this.apiVersion = 'v21.0';
    this._recentOutbound = new Map(); // dedupeKey -> timestamp
  }

  getCredentials() {
    const integrations = dataStore.getIntegrations(true);
    const wa = integrations?.whatsapp || {};
    return {
      token: process.env.WHATSAPP_TOKEN || wa.token || '',
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || wa.phoneNumberId || '',
      wabaId: process.env.WHATSAPP_WABA_ID || wa.wabaId || '',
      verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || wa.verifyToken || this.defaultVerifyToken,
      appSecret: process.env.WHATSAPP_APP_SECRET || wa.appSecret || ''
    };
  }

  /**
   * Verify HMAC-SHA256 Webhook Signature from Meta
   */
  verifySignature(rawBody, signatureHeader) {
    const { appSecret } = this.getCredentials();
    if (!appSecret || !Buffer.isBuffer(rawBody) || typeof signatureHeader !== 'string'
      || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader)) {
      return { valid: false, checked: false };
    }

    const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
    const supplied = Buffer.from(signatureHeader.slice('sha256='.length), 'hex');
    return { valid: crypto.timingSafeEqual(expected, supplied), checked: true };
  }

  /**
   * Test Live WhatsApp Cloud API Connection
   */
  async testConnection(customCreds = null) {
    const savedCreds = this.getCredentials();
    const token = customCreds?.token ?? savedCreds.token;
    const phoneNumberId = customCreds?.phoneNumberId ?? savedCreds.phoneNumberId;

    if (!token || !phoneNumberId) {
      return {
        success: false,
        error: 'Missing credentials. Both Phone Number ID and Access Token are required.',
        code: 'MISSING_CREDENTIALS'
      };
    }

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${phoneNumberId}?fields=id,verified_name,display_phone_number,quality_rating,code_verification_status`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });

      const data = await res.json();

      if (!res.ok) {
        return {
          success: false,
          error: data.error?.message || `Meta Graph API responded with status ${res.status}`,
          code: data.error?.code || 'META_API_ERROR',
          type: data.error?.type || 'OAuthException',
          fbtrace_id: data.error?.fbtrace_id
        };
      }

      return {
        success: true,
        phoneNumberId: data.id,
        verifiedName: data.verified_name || 'DMH Hospital Patient Desk',
        displayPhoneNumber: data.display_phone_number || phoneNumberId,
        qualityRating: data.quality_rating || 'GREEN',
        codeVerificationStatus: data.code_verification_status || 'VERIFIED',
        apiVersion: this.apiVersion
      };
    } catch (err) {
      return {
        success: false,
        error: err.message,
        code: 'NETWORK_ERROR'
      };
    }
  }

  /**
   * Verify Webhook Subscription (Handshake with Meta)
   */
  verifyWebhook(query) {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];
    const configured = this.getCredentials().verifyToken?.trim();

    if (mode !== 'subscribe' || typeof token !== 'string' || !configured
      || ['wa_sandbox_verify_2026', 'dmh_hospital_secure_token_2026'].includes(configured)
      || typeof challenge !== 'string' || !challenge) {
      return { success: false, error: 'Verification token mismatch' };
    }

    const supplied = Buffer.from(token);
    const expected = Buffer.from(configured);
    if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) {
      return { success: true, challenge };
    }
    return { success: false, error: 'Verification token mismatch' };
  }

  /**
   * Parse Inbound Webhook Payload from Meta
   */
  parseInboundPayload(body) {
    try {
      const msg = body.message;
      const contacts = Array.isArray(body.contacts) ? body.contacts : [];
      const contact = contacts.find(candidate => candidate?.wa_id === msg.from) || contacts[0] || {};
      const phone = msg.from;
      const pushName = contact.profile?.name || '';
      const providerTime = new Date(Number(msg.timestamp) * 1000);
      const timestamp = Number(msg.timestamp) > 0 && Number.isFinite(providerTime.getTime())
        ? providerTime.toISOString() : new Date().toISOString();

      let message = '';
      let mediaId = '';
      let mediaType = msg.type || 'text';
      let mimeType = '';
      let fileName = '';

      const extractedCaption = msg[msg.type]?.caption || msg.text?.body || '';

      switch (msg.type) {
        case 'text':
          message = msg.text?.body || '';
          break;
        case 'image':
          message = extractedCaption;
          mediaId = msg.image?.id || '';
          mimeType = msg.image?.mime_type || 'image/jpeg';
          fileName = msg.image?.filename || `WhatsApp image${mediaExtension(mimeType)}`;
          break;
        case 'video':
          message = extractedCaption;
          mediaId = msg.video?.id || '';
          mimeType = msg.video?.mime_type || 'video/mp4';
          fileName = msg.video?.filename || `WhatsApp video${mediaExtension(mimeType)}`;
          break;
        case 'document': {
          message = extractedCaption;
          mediaId = msg.document?.id || '';
          const filename = msg.document?.filename || '';
          const isDocx = msg.document?.mime_type === docxMimeType || /\.docx$/i.test(filename);
          mimeType = isDocx ? docxMimeType : msg.document?.mime_type || 'application/pdf';
          fileName = filename || `WhatsApp document${mediaExtension(mimeType)}`;
          if (isDocx && !path.extname(fileName)) fileName += '.docx';
          break;
        }
        case 'audio':
          mediaId = msg.audio?.id || '';
          mimeType = msg.audio?.mime_type || 'audio/ogg';
          fileName = msg.audio?.filename || `WhatsApp audio${mediaExtension(mimeType)}`;
          break;
        case 'sticker':
          mediaId = msg.sticker?.id || '';
          mimeType = msg.sticker?.mime_type || 'image/webp';
          fileName = msg.sticker?.filename || 'WhatsApp sticker.webp';
          mediaType = 'image';
          message = extractedCaption;
          break;
        case 'location':
          message = `📍 Location: ${msg.location?.name || ''} (${msg.location?.latitude}, ${msg.location?.longitude})${msg.location?.address ? ' - ' + msg.location.address : ''}`;
          break;
        case 'contacts':
          const cName = msg.contacts?.[0]?.name?.formatted_name || '';
          const cPhone = msg.contacts?.[0]?.phones?.[0]?.phone || '';
          message = `👤 Shared Contact: ${cName} (${cPhone})`;
          break;
        case 'button':
          message = msg.button?.text || msg.button?.payload || '[Button Reply]';
          break;
        case 'reaction':
          message = `[Reaction: ${msg.reaction?.emoji || '👍'}]`;
          break;
        case 'interactive':
          const btnReply = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '';
          message = btnReply || '[Interactive Response]';
          break;
        default:
          message = extractedCaption || `[Message type: ${msg.type}]`;
      }

      return {
        id: msg.id,
        phone,
        pushName,
        message,
        mediaId,
        mediaType,
        mimeType,
        fileName,
        timestamp
      };
    } catch (e) {
      console.warn('Could not parse a WhatsApp message');
      return null;
    }
  }

  /**
   * Download Media Binary from Meta Cloud API
   */
  async downloadMedia(mediaId, mimeType, suggestedFileName, archiveKey) {
    const creds = this.getCredentials();
    const fileName = attachmentName(suggestedFileName, mediaExtension(mimeType || ''));
    const operation = 'in:' + archiveKey;
    let partialPath;
    const success = ({ filename, filePath }, size) => ({
      success: true, filePath, fileName: filename, attachmentFileName: filename,
      fileSize: size, sizeEst: Math.round(size / 1024) + ' KB'
    });

    try {
      partialPath = await stagePath(archiveKey);
      const existing = await findArchivedAttachment(operation);
      if (existing) return success(existing, existing.size);
      await fs.promises.unlink(partialPath).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });

      const signal = AbortSignal.timeout(MEDIA_TIMEOUT_MS);
      let size = 0;
      if (/^(media_ecg_sample|test_)/.test(mediaId)) {
        const sample = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#0f172a"/><path d="M50 150h70l30-50 30 110 30-60h120l30-50 30 110 30-60h130" fill="none" stroke="#00c0a3" stroke-width="4"/></svg>';
        size = Buffer.byteLength(sample);
        await fs.promises.writeFile(partialPath, sample, { mode: 0o600 });
      } else {
        if (!creds.token) return { success: false, code: 'META_MEDIA_NOT_CONFIGURED', retryable: true };
        const graphUrl = new URL('https://graph.facebook.com/' + this.apiVersion + '/' + encodeURIComponent(mediaId));
        if (creds.phoneNumberId) graphUrl.searchParams.set('phone_number_id', creds.phoneNumberId);
        const headers = { Authorization: 'Bearer ' + creds.token, 'User-Agent': 'curl/8.5.0' };
        const metadata = await fetch(graphUrl, { headers, signal, redirect: 'error' });
        if (!metadata.ok) {
          await metadata.body?.cancel();
          return mediaResponseError(metadata);
        }

        const { url } = await metadata.json();
        const direct = new URL(url);
        if (direct.protocol !== 'https:'
          || !['lookaside.fbsbx.com', 'lookaside.facebook.com'].includes(direct.hostname)
          || direct.username || direct.password || direct.port) return { success: false, code: 'META_MEDIA_ORIGIN' };

        const binary = await fetch(direct, { headers, signal, redirect: 'error' });
        if (!binary.ok || Number(binary.headers.get('content-length')) > MAX_INBOUND_MEDIA_BYTES) {
          await binary.body?.cancel();
          return binary.ok ? { success: false, code: 'MEDIA_TOO_LARGE' } : mediaResponseError(binary);
        }
        if (!binary.body) return { success: false, code: 'META_MEDIA_EMPTY', retryable: true };

        const limit = new Transform({
          transform(chunk, encoding, done) {
            size += chunk.length;
            if (size > MAX_INBOUND_MEDIA_BYTES) {
              done(Object.assign(new Error('Media size exceeded'), { code: 'MEDIA_TOO_LARGE' }));
            } else {
              done(null, chunk);
            }
          }
        });
        await pipeline(Readable.fromWeb(binary.body), limit, fs.createWriteStream(partialPath, { flags: 'wx', mode: 0o600 }), { signal });
      }

      return success(await publishAttachment(operation, fileName, partialPath), size);
    } catch (error) {
      if (error.code === 'MEDIA_TOO_LARGE') return { success: false, code: 'MEDIA_TOO_LARGE' };
      return { success: false, code: 'MEDIA_IO_ERROR', retryable: true };
    } finally {
      if (partialPath) await fs.promises.unlink(partialPath).catch(() => {});
    }
  }

  /**
   * Send WhatsApp Message (Text or Media)
   */
  async sendMessage({ to, text, mediaType = 'text', mediaUrl, filename, caption, skipContentDedupe = false }) {
    const creds = this.getCredentials();
    const cleanPhone = String(to).replace(/[^\d]/g, '');
    const cleanBody = String(text || caption || '').trim().toLowerCase().replace(/\s+/g, ' ');

    // Anti-duplicate debounce guard (prevents webhook + poller double sends to Meta)
    const dedupeKey = `${cleanPhone}:${mediaType}:${cleanBody}`;
    const now = Date.now();
    const lastSent = this._recentOutbound.get(dedupeKey);
    if (!skipContentDedupe && lastSent && (now - lastSent) < 60000) {
      console.warn(`🛑 [WHATSAPP-DEDUPE] Suppressing duplicate outbound message to +${cleanPhone} (identical message sent ${(now - lastSent)/1000}s ago)`);
      return {
        success: true,
        suppressedDuplicate: true,
        messageId: `suppressed_dup_${now}`,
        to: cleanPhone,
        text
      };
    }
    if (!skipContentDedupe) {
      this._recentOutbound.delete(dedupeKey);
      this._recentOutbound.set(dedupeKey, now);
      if (this._recentOutbound.size > 2048) this._recentOutbound.delete(this._recentOutbound.keys().next().value);
    }

    if (!liveMessagingEnabled || !creds.token || !creds.phoneNumberId) {
      return {
        success: true,
        simulated: true,
        messageId: `wamid.HBgL${Date.now()}SIMULATED`,
        to: cleanPhone,
        text,
        mediaType,
        note: 'Sent via DMH Native WhatsApp Engine (Simulated Dev Mode)'
      };
    }

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${creds.phoneNumberId}/messages`;
      let payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone
      };

      if (mediaType === 'text' || !mediaUrl) {
        payload.type = 'text';
        payload.text = { preview_url: false, body: text };
      } else if (mediaType === 'image') {
        payload.type = 'image';
        payload.image = { link: mediaUrl, caption: caption || text || '' };
      } else if (mediaType === 'document') {
        payload.type = 'document';
        payload.document = { link: mediaUrl, caption: caption || text || '', filename: filename || 'document.pdf' };
      } else if (mediaType === 'audio') {
        payload.type = 'audio';
        payload.audio = { link: mediaUrl };
      } else if (mediaType === 'video') {
        payload.type = 'video';
        payload.video = { link: mediaUrl, caption: caption || text || '' };
      }

      return await this.postMessage(url, creds.token, payload);
    } catch (err) {
      console.warn('WhatsApp send failed', { code: err.code || 'META_SEND_ERROR' });
      return {
        success: false,
        error: 'WhatsApp did not confirm whether the reply was sent.',
        uncertain: true
      };
    }
  }

  async postMessage(url, accessToken, payload) {
    const options = {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
    let response = await fetch(url, { ...options, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      const delay = retryAfter === null ? 750 : Number(retryAfter) * 1000;
      if (Number.isFinite(delay) && delay >= 0 && delay <= 2000) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, delay));
        response = await fetch(url, { ...options, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
      }
    }

    const data = await response.json().catch(() => ({}));
    const messageId = data.messages?.[0]?.id;
    if (response.ok && messageId) return { success: true, messageId, data };
    const uncertain = response.ok || response.status === 408 || response.status >= 500;
    return {
      success: false,
      uncertain,
      error: uncertain ? 'WhatsApp did not confirm whether the reply was sent.'
        : (data.error?.message || 'WhatsApp rejected the reply (HTTP ' + response.status + ').')
    };
  }

  /**
   * Upload binary media to Meta WhatsApp Cloud API
   */
  async uploadMedia(buffer, mimeType, filename) {
    const creds = this.getCredentials();
    if (!creds.token || !creds.phoneNumberId) {
      return { success: false, error: 'No WhatsApp credentials configured' };
    }

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${creds.phoneNumberId}/media`;
      const formData = new FormData();
      formData.append('messaging_product', 'whatsapp');
      formData.append('type', mimeType || 'application/octet-stream');
      const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
      formData.append('file', blob, filename || 'attachment');

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${creds.token}`
        },
        body: formData,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || `Upload failed with status ${res.status}`);
      }

      return {
        success: true,
        mediaId: data.id
      };
    } catch (err) {
      console.warn('⚠️ Meta direct media upload warning:', err.message);
      return {
        success: false,
        error: err.message
      };
    }
  }

  /**
   * Send Media Attachment (Images, PDFs, Documents, Audio, Video) to WhatsApp
   */
  async sendMediaAttachment({
    to, filePath, buffer, mimeType, filename, caption = '',
    skipContentDedupe = false, allowLinkFallback = true
  }) {
    const cleanPhone = String(to).replace(/[^\d]/g, '');
    let fileBuffer = buffer;
    if (!fileBuffer && filePath && fs.existsSync(filePath)) {
      fileBuffer = await fs.promises.readFile(filePath);
    }
    if (!fileBuffer) {
      throw new Error('No media buffer or valid filePath provided');
    }

    // Determine media category and normalize MIME type for Meta API
    let mediaCategory = 'document';
    const lowerMime = (mimeType || '').toLowerCase();
    const lowerName = (filename || '').toLowerCase();

    let finalMime = mimeType || '';
    if (lowerName.endsWith('.pdf')) {
      finalMime = 'application/pdf';
      mediaCategory = 'document';
    } else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
      finalMime = 'image/jpeg';
      mediaCategory = 'image';
    } else if (lowerName.endsWith('.png')) {
      finalMime = 'image/png';
      mediaCategory = 'image';
    } else if (lowerName.endsWith('.webp')) {
      finalMime = 'image/webp';
      mediaCategory = 'image';
    } else if (lowerName.endsWith('.mp3')) {
      finalMime = 'audio/mpeg';
      mediaCategory = 'audio';
    } else if (lowerName.endsWith('.ogg')) {
      finalMime = 'audio/ogg';
      mediaCategory = 'audio';
    } else if (lowerName.endsWith('.mp4')) {
      finalMime = 'video/mp4';
      mediaCategory = 'video';
    } else if (lowerName.endsWith('.docx')) {
      finalMime = docxMimeType;
      mediaCategory = 'document';
    } else if (lowerName.endsWith('.xlsx')) {
      finalMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      mediaCategory = 'document';
    } else if (lowerMime.startsWith('image/')) {
      mediaCategory = 'image';
    } else if (lowerMime.startsWith('audio/')) {
      mediaCategory = 'audio';
    } else if (lowerMime.startsWith('video/')) {
      mediaCategory = 'video';
    } else {
      mediaCategory = 'document';
      if (!finalMime) finalMime = 'application/octet-stream';
    }

    const creds = this.getCredentials();
    if (!liveMessagingEnabled || !creds.token || !creds.phoneNumberId) {
      return {
        success: true,
        simulated: true,
        messageId: `wamid.SIM_MEDIA_${Date.now()}`,
        to: cleanPhone,
        mediaCategory,
        filename
      };
    }

    // Anti-duplicate debounce guard
    const dedupeKey = `${cleanPhone}:${mediaCategory}:${filename || ''}:${caption || ''}`;
    const now = Date.now();
    const lastSent = this._recentOutbound.get(dedupeKey);
    if (!skipContentDedupe && lastSent && (now - lastSent) < 60000) {
      console.warn(`🛑 [WHATSAPP-DEDUPE] Suppressing duplicate outbound media to +${cleanPhone}`);
      return {
        success: true,
        suppressedDuplicate: true,
        messageId: `suppressed_dup_media_${now}`,
        to: cleanPhone
      };
    }
    if (!skipContentDedupe) {
      this._recentOutbound.delete(dedupeKey);
      this._recentOutbound.set(dedupeKey, now);
      if (this._recentOutbound.size > 2048) this._recentOutbound.delete(this._recentOutbound.keys().next().value);
    }

    try {
      // 1. Try uploading binary directly to Meta
      const uploadRes = await this.uploadMedia(fileBuffer, finalMime, filename);
      let sendPayload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: mediaCategory
      };

      if (uploadRes.success && uploadRes.mediaId) {
        const mediaObj = { id: uploadRes.mediaId };
        if (caption && (mediaCategory === 'image' || mediaCategory === 'document' || mediaCategory === 'video')) {
          mediaObj.caption = caption;
        }
        if (mediaCategory === 'document') {
          mediaObj.filename = filename || 'document.pdf';
        }
        sendPayload[mediaCategory] = mediaObj;
      } else if (!allowLinkFallback) {
        return { success: false, error: uploadRes.error || 'WhatsApp could not upload this attachment.' };
      } else {
        // 2. Fallback to signed public HTTPS link
        const diskFile = filePath ? path.basename(filePath) : filename;
        const mediaToken = authService.generateMediaToken(diskFile);
        const mediaUrl = `https://dmhwhatsapp.duckdns.org/api/media/view/${encodeURIComponent(diskFile)}?token=${encodeURIComponent(mediaToken)}`;
        const mediaObj = { link: mediaUrl };
        if (caption && (mediaCategory === 'image' || mediaCategory === 'document' || mediaCategory === 'video')) {
          mediaObj.caption = caption;
        }
        if (mediaCategory === 'document') {
          mediaObj.filename = filename || 'document.pdf';
        }
        sendPayload[mediaCategory] = mediaObj;
      }

      const url = 'https://graph.facebook.com/' + this.apiVersion + '/' + creds.phoneNumberId + '/messages';
      return await this.postMessage(url, creds.token, sendPayload);
    } catch (err) {
      console.warn('WhatsApp media send failed', { code: err.code || 'META_SEND_ERROR' });
      return { success: false, uncertain: true, error: 'WhatsApp did not confirm whether the attachment was sent.' };
    }
  }

  /**
   * Get Current Webhook Subscription Status from Meta Graph API
   */
  async getWebhookSubscriptionStatus() {
    const creds = this.getCredentials();
    if (!creds.token || !creds.wabaId) {
      return { success: false, configured: false };
    }

    try {
      const url = `https://graph.facebook.com/${this.apiVersion}/${creds.wabaId}/subscribed_apps`;
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${creds.token}` }
      });
      const data = await res.json();
      const mySub = data?.data?.find(d => d.override_callback_uri || d.whatsapp_business_api_data?.id);

      return {
        success: res.ok,
        configured: !!mySub,
        overrideUri: mySub?.override_callback_uri || null,
        data: data?.data || []
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
}

export const whatsappService = new WhatsAppService();

