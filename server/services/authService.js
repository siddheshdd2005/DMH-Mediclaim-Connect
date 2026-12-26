import crypto from 'crypto';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { liveMessagingEnabled } from '../runtimeMode.js';

const derivePassword = promisify(crypto.pbkdf2);
// Retain the existing key for previously issued provider file links.
const MEDIA_LINK_KEY = process.env.JWT_SECRET || 'dmh_hospital_production_secret_key_2026_clinical_vault';
const SESSION_KEY = process.env.JWT_SECRET || (liveMessagingEnabled
  ? fs.readFileSync(new URL('../../.dmh-deploy/session-signing.key', import.meta.url), 'utf8').trim()
  : MEDIA_LINK_KEY);
if (liveMessagingEnabled && (SESSION_KEY.length < 32 || SESSION_KEY === 'dmh_hospital_production_secret_key_2026_clinical_vault')) {
  throw new Error('The live bridge needs a private session-signing key.');
}
const TOKEN_EXPIRY_MS = 12 * 60 * 60 * 1000; // 12 hours
const TEMPORARY_PASSWORD_TTL_MS = 48 * 60 * 60 * 1000;

export function validNewPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128 && password === password.trim();
}

class AuthService {
  /**
   * Hash a plain password with PBKDF2 (SHA-512, 100,000 iterations)
   */
  hashPassword(password, salt = null) {
    const useSalt = salt || crypto.randomBytes(32).toString('hex');
    const hash = crypto.pbkdf2Sync(password, useSalt, 100000, 64, 'sha512').toString('hex');
    return { hash, salt: useSalt };
  }

  async hashNewPassword(password) {
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = await derivePassword(password, salt, 100000, 64, 'sha512');
    return { hash: hash.toString('hex'), salt };
  }

  async createTemporaryPassword() {
    const password = crypto.randomBytes(18).toString('base64url');
    const credentials = await this.hashNewPassword(password);
    return { ...credentials, password, expiresAt: Date.now() + TEMPORARY_PASSWORD_TTL_MS };
  }

  /**
   * Verify password against stored hash and salt in constant time
   */
  async verifyPassword(password, storedHash, salt) {
    if (!password || !storedHash || !salt) return false;
    try {
      const hashBuf = await derivePassword(password, salt, 100000, 64, 'sha512');
      const storedBuf = Buffer.from(storedHash, 'hex');
      if (hashBuf.length !== storedBuf.length) return false;
      return crypto.timingSafeEqual(hashBuf, storedBuf);
    } catch (err) {
      console.error('Password verification error:', err);
      return false;
    }
  }

  /**
   * Issue a signed cryptographic token (HMAC-SHA256)
   */
  generateToken(user, sessionVersion) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      roleLabel: user.roleLabel || user.role_label,
      initials: user.initials,
      department: user.department || 'General Medicine',
      permissions: typeof user.permissions === 'string' ? JSON.parse(user.permissions) : (user.permissions || []),
      sessionVersion,
      exp: Date.now() + TOKEN_EXPIRY_MS
    })).toString('base64url');

    const signature = crypto.createHmac('sha256', SESSION_KEY)
      .update(`${header}.${payload}`)
      .digest('base64url');

    return `${header}.${payload}.${signature}`;
  }

  /**
   * Verify token and extract payload in constant time
   */
  verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [header, payload, signature] = parts;
    try {
      const expectedSig = crypto.createHmac('sha256', SESSION_KEY)
        .update(`${header}.${payload}`)
        .digest('base64url');

      const sigBuf = Buffer.from(signature);
      const expectedBuf = Buffer.from(expectedSig);
      if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
      }

      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (decoded.exp && Date.now() > decoded.exp) {
        return null; // Expired
      }

      return decoded;
    } catch (e) {
      return null;
    }
  }

  generateMediaSession(user) {
    const payload = `${user.id}.${user.exp}.${user.sessionVersion}.${crypto.randomBytes(16).toString('base64url')}`;
    const signature = crypto.createHmac('sha256', SESSION_KEY)
      .update(`media-session:${payload}`)
      .digest('base64url');
    return `${payload}.${signature}`;
  }

  verifyMediaSession(token) {
    const match = token?.match(/^(\d+)\.(\d+)\.(?:(\d+)\.)?[\w-]{22}\.([\w-]{43})$/);
    if (!match) return null;

    const [, id, expiry, version = '0', signature] = match;
    const userId = Number(id);
    const exp = Number(expiry);
    const sessionVersion = Number(version);
    if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(exp) || exp <= Date.now()
      || !Number.isSafeInteger(sessionVersion)) return null;

    const expected = crypto.createHmac('sha256', SESSION_KEY)
      .update(`media-session:${token.slice(0, -(signature.length + 1))}`)
      .digest('base64url');
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? { id: userId, sessionVersion } : null;
  }

  /**
   * Generate a signed temporary token specifically for viewing a clinical media file (valid for 72 hours)
   */
  generateMediaToken(filename) {
    const exp = Date.now() + 72 * 60 * 60 * 1000;
    const payload = `${filename}:${exp}`;
    const sig = crypto.createHmac('sha256', SESSION_KEY).update(payload).digest('hex');
    return Buffer.from(`${payload}:${sig}`).toString('base64url');
  }

  /**
   * Verify a signed token scoped to a specific media file.
   */
  verifyMediaAccess(token, filename, legacy = false) {
    if (!token) return false;

    try {
      const decoded = Buffer.from(token, 'base64url').toString('utf8');
      const match = decoded.match(/^(.*):(\d+):([a-f0-9]{64})$/);
      if (!match) return false;
      const [, tokenFilename, expStr, sig] = match;
      const exp = Number(expStr);
      if (!Number.isSafeInteger(exp) || Date.now() >= exp || tokenFilename !== filename) return false;
      const expectedSig = crypto.createHmac('sha256', legacy ? MEDIA_LINK_KEY : SESSION_KEY)
        .update(tokenFilename + ':' + expStr).digest('hex');
      const sigBuf = Buffer.from(sig, 'hex');
      const expBuf = Buffer.from(expectedSig, 'hex');

      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Extract token from Express Request (Authorization header or query param)
   */
  extractToken(req) {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    if (req.query && req.query.token) {
      return String(req.query.token).trim();
    }
    return null;
  }
}

export const authService = new AuthService();

