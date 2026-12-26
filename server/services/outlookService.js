import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { archiveBuffer, attachmentName } from './attachmentArchive.js';
import { dataStore } from '../dataStore.js';
import { auditLogger } from './auditLogger.js';
import { whatsappService } from './whatsappService.js';

export const WHATSAPP_FORWARD_HEADER = 'x-dmh-whatsapp-forward';
export const WHATSAPP_PATIENT_LABEL = '[Patient]';
const forwardedMessageIdPattern = /^<dmh-wa-[0-9a-f-]+@dmhwhatsapp\.duckdns\.org>$/i;
const pendingWhatsAppThreadPrefix = 'pending-wa:';

class OutlookService {
  constructor() {
    this.forwardedMessageIds = new Set();
    this.filedOutlookCopies = new Set();
    this.quoteBoundary = /(?:^|\n)\s*[_—–-]{3,}|\nFrom:[\s\S]|\n(?:On[\s\S]+?wrote:)|(?:-----Original Message-----)/i;
    this._cachedAccessToken = null;
    this._tokenExpiresAt = 0;
    this._pendingPkce = new Map(); // state -> { verifier, redirectUri, createdAt }
    this._recentDispatchedReplies = new Map(); // dedupe key -> timestamp
    this._recentInboundAttachments = new Map(); // key -> timestamp (prevents echo of patient inbound files)
    this._pollerInterval = null;
    this._broadcastFn = null;
  }

  getCredentials() {
    const integrations = dataStore.getIntegrations(true);
    const out = integrations?.outlook || {};
    const clientId = process.env.AZURE_CLIENT_ID || out.clientId || '';
    const mailboxEmail = (process.env.MAILBOX_EMAIL || out.mailboxEmail || '').trim();
    return {
      clientId,
      clientSecret: process.env.AZURE_CLIENT_SECRET || out.clientSecret || '',
      tenantId: process.env.AZURE_TENANT_ID || out.tenantId || '',
      mailboxEmail,
      clientState: out.clientState || (clientId && mailboxEmail ? 'wa-outlook-bridge-<dmhtest123>' : ''),
      refreshToken: out.refreshToken || '',
      accessTokenCache: out.accessTokenCache || '',
      accessTokenExpiry: out.accessTokenExpiry || ''
    };
  }

  getAuthority(creds = null) {
    const c = creds || this.getCredentials();
    const email = (c?.mailboxEmail || '').toLowerCase();
    if (email.endsWith('@outlook.com') || email.endsWith('@hotmail.com') || email.endsWith('@live.com')) {
      return 'common';
    }
    return c?.tenantId || 'common';
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // INTERACTIVE OAUTH2 AUTHORIZATION CODE FLOW (PKCE) — Works with Security Defaults & MFA
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Generates Microsoft OAuth2 Authorization URL with PKCE
   */
  getAuthorizationUrl(redirectUri) {
    const creds = this.getCredentials();
    if (!creds.clientId) throw new Error('Save an Azure Client ID before signing in to Outlook.');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');

    this._pendingPkce.set(state, { verifier, redirectUri, createdAt: Date.now() });

    // Clean up states older than 15 minutes
    for (const [s, data] of this._pendingPkce.entries()) {
      if (Date.now() - data.createdAt > 15 * 60 * 1000) {
        this._pendingPkce.delete(s);
      }
    }

    const authEndpoint = this.getAuthority(creds);
    const url = new URL(`https://login.microsoftonline.com/${authEndpoint}/oauth2/v2.0/authorize`);
    url.searchParams.append('client_id', creds.clientId);
    url.searchParams.append('response_type', 'code');
    url.searchParams.append('redirect_uri', redirectUri);
    url.searchParams.append('response_mode', 'query');
    url.searchParams.append('scope', 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/User.Read offline_access openid profile');
    url.searchParams.append('code_challenge', challenge);
    url.searchParams.append('code_challenge_method', 'S256');
    url.searchParams.append('state', state);
    url.searchParams.append('prompt', 'select_account');

    return { authUrl: url.toString(), state, redirectUri };
  }

  /**
  /**
   * Checks if a string looks like a valid Azure Client Secret Value rather than a Secret ID (UUID).
   */
  _isValidSecret(secret) {
    if (!secret || typeof secret !== 'string') return false;
    const trimmed = secret.trim();
    if (!trimmed) return false;
    // Azure Secret IDs are GUIDs (8-4-4-4-12 hex). Secret Values are NOT GUIDs.
    const isGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    return !isGuid;
  }

  /**
   * Exchanges Authorization Code + PKCE Verifier for Access & Refresh Tokens
   */
  async handleAuthorizationCallback(code, state, fallbackRedirectUri) {
    const pending = state ? this._pendingPkce.get(state) : null;
    const verifier = pending?.verifier;
    const redirectUri = pending?.redirectUri || fallbackRedirectUri;
    if (state) this._pendingPkce.delete(state);

    const creds = this.getCredentials();
    if (!creds.clientId) throw new Error('Save an Azure Client ID before signing in to Outlook.');
    const authEndpoint = this.getAuthority(creds);
    const tokenUrl = `https://login.microsoftonline.com/${authEndpoint}/oauth2/v2.0/token`;
    const params = new URLSearchParams();
    params.append('client_id', creds.clientId);
    params.append('grant_type', 'authorization_code');
    params.append('code', code);
    params.append('redirect_uri', redirectUri);
    if (verifier) {
      params.append('code_verifier', verifier);
    }
    if (this._isValidSecret(creds.clientSecret)) {
      params.append('client_secret', creds.clientSecret);
    } else if (creds.clientSecret) {
      console.warn('⚠️ Stored clientSecret appears to be an Azure Secret ID (UUID), not Secret Value. Omitting from token request to avoid AADSTS7000215.');
    }

    let res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    let data = await res.json();

    // If client secret was rejected with AADSTS7000215, retry with pure PKCE (without secret)
    if ((!res.ok || data.error) && params.has('client_secret') && (data.error_description?.includes('AADSTS7000215') || data.error === 'invalid_client')) {
      console.warn('⚠️ Client secret rejected by Microsoft (AADSTS7000215). Retrying with pure PKCE...');
      params.delete('client_secret');
      res = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString()
      });
      data = await res.json();
    }

    if (!res.ok || data.error) {
      const errMsg = data.error_description || data.error || `Token exchange failed with HTTP ${res.status}`;
      console.error('OAuth token exchange failed:', errMsg);
      throw new Error(errMsg);
    }

    const expiresAt = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
    this._cachedAccessToken = data.access_token;
    this._tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;

    dataStore.updateIntegrations({
      outlook: {
        refreshToken: data.refresh_token || '',
        accessTokenCache: data.access_token,
        accessTokenExpiry: expiresAt
      }
    });

    console.log('✅ Interactive OAuth2 Auth completed successfully! Refresh token stored.');
    setTimeout(() => this.pollForReplies(), 2000);
    return { success: true, expiresAt, mailbox: creds.mailboxEmail };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DEVICE CODE FLOW — One-time interactive user authentication
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Step 1: Initiate Device Code Flow
   * Returns { user_code, verification_uri, device_code, message }
   */
  async startDeviceCodeAuth() {
    const creds = this.getCredentials();
    if (!creds.clientId) {
      throw new Error('Azure Client ID is required. Configure it in Settings → Integrations.');
    }

    const url = `https://login.microsoftonline.com/${creds.tenantId}/oauth2/v2.0/devicecode`;
    const params = new URLSearchParams();
    params.append('client_id', creds.clientId);
    params.append('scope', 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access openid profile');

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error_description || data.error || `Device code request failed: ${res.status}`);
    }

    console.log(`🔑 Device Code Auth initiated. User code: ${data.user_code}`);
    console.log(`   → Open ${data.verification_uri} and enter code: ${data.user_code}`);

    return {
      user_code: data.user_code,
      verification_uri: data.verification_uri,
      device_code: data.device_code,
      expires_in: data.expires_in,
      interval: data.interval || 5,
      message: data.message
    };
  }

  /**
   * Step 2: Poll for Device Code completion
   * Call this after user has been shown the code. Polls Microsoft until user completes login.
   */
  async pollDeviceCodeAuth(deviceCode) {
    const creds = this.getCredentials();
    const url = `https://login.microsoftonline.com/${creds.tenantId}/oauth2/v2.0/token`;
    const params = new URLSearchParams();
    params.append('grant_type', 'urn:ietf:params:oauth:grant-type:device_code');
    params.append('client_id', creds.clientId);
    params.append('device_code', deviceCode);

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await res.json();

    if (data.error === 'authorization_pending') {
      return { status: 'pending', message: 'Waiting for user to complete login...' };
    }

    if (data.error === 'authorization_declined') {
      return { status: 'declined', message: 'User declined the authorization request.' };
    }

    if (data.error === 'expired_token') {
      return { status: 'expired', message: 'Device code expired. Please start a new auth flow.' };
    }

    if (data.error) {
      return { status: 'error', message: data.error_description || data.error };
    }

    // Success! Store tokens
    const expiresAt = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
    this._cachedAccessToken = data.access_token;
    this._tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;

    // Persist refresh token in store
    dataStore.updateIntegrations({
      outlook: {
        refreshToken: data.refresh_token || '',
        accessTokenCache: data.access_token,
        accessTokenExpiry: expiresAt
      }
    });

    console.log('✅ Device Code Auth completed successfully! Tokens stored.');
    console.log(`   Access token expires: ${expiresAt}`);
    console.log(`   Refresh token: ${data.refresh_token ? '✓ Received' : '✗ Not received'}`);

    return {
      status: 'success',
      message: 'Authentication successful! Outlook is now connected.',
      expiresAt,
      hasRefreshToken: !!data.refresh_token
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TOKEN MANAGEMENT — Automatic refresh + caching
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Get a valid access token. Tries (in order):
   * 1. In-memory cache (if not expired)
   * 2. Refresh token flow (if refresh token available)
   * 3. Client credentials flow (if client secret available — for M365 work accounts)
   * Throws if no auth method is available.
   */
  async getAccessToken(customCreds = null) {
    const creds = customCreds || this.getCredentials();

    // 1. Check in-memory cache
    if (this._cachedAccessToken && this._tokenExpiresAt > Date.now() + 60000) {
      return this._cachedAccessToken;
    }

    // 2. Delegated refresh token flow (always preferred for @outlook.com consumer mailboxes)
    if (creds.refreshToken) {
      try {
        const token = await this._refreshAccessToken(creds);
        return token;
      } catch (err) {
        console.warn('⚠️ Refresh token flow failed:', err.message);
      }
    }

    // 3. Check persisted cache
    if (creds.accessTokenCache && creds.accessTokenExpiry) {
      const expiryTime = new Date(creds.accessTokenExpiry).getTime();
      if (expiryTime > Date.now() + 60000) {
        this._cachedAccessToken = creds.accessTokenCache;
        this._tokenExpiresAt = expiryTime;
        return this._cachedAccessToken;
      }
    }

    // 4. Client credentials flow (application — only for M365 work/school accounts)
    if (creds.clientId && this._isValidSecret(creds.clientSecret)) {
      try {
        const token = await this._clientCredentialsToken(creds);
        return token;
      } catch (err) {
        console.warn('⚠️ Client credentials flow failed:', err.message);
      }
    }

    throw new Error(
      'No valid authentication method available. ' +
      'Please connect your Outlook account via Settings → Integrations → "Connect Outlook Account".'
    );
  }

  async _refreshAccessToken(creds) {
    const authEndpoint = this.getAuthority(creds);
    const url = `https://login.microsoftonline.com/${authEndpoint}/oauth2/v2.0/token`;
    const params = new URLSearchParams();
    params.append('client_id', creds.clientId);
    params.append('grant_type', 'refresh_token');
    params.append('refresh_token', creds.refreshToken);
    params.append('scope', 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access');

    // Add client_secret only if it is a real secret value (not an Azure Secret ID GUID)
    if (this._isValidSecret(creds.clientSecret)) {
      params.append('client_secret', creds.clientSecret);
    }

    let res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    let data = await res.json();

    // If refresh failed because of invalid client_secret, retry without client_secret
    if (!res.ok && params.has('client_secret') && data.error_description?.includes('AADSTS7000215')) {
      params.delete('client_secret');
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString()
      });
      data = await res.json();
    }

    if (!res.ok) {
      throw new Error(data.error_description || data.error || `Refresh token error ${res.status}`);
    }

    const expiresAt = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
    this._cachedAccessToken = data.access_token;
    this._tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;

    // Persist new tokens (Microsoft may rotate refresh tokens)
    const updates = {
      accessTokenCache: data.access_token,
      accessTokenExpiry: expiresAt
    };
    if (data.refresh_token) {
      updates.refreshToken = data.refresh_token;
    }
    dataStore.updateIntegrations({ outlook: updates });

    console.log('🔄 Access token refreshed via refresh_token. Expires:', expiresAt);
    return data.access_token;
  }

  async _clientCredentialsToken(creds) {
    const url = `https://login.microsoftonline.com/${creds.tenantId}/oauth2/v2.0/token`;
    const params = new URLSearchParams();
    params.append('client_id', creds.clientId);
    params.append('client_secret', creds.clientSecret);
    params.append('grant_type', 'client_credentials');
    params.append('scope', 'https://graph.microsoft.com/.default');

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error_description || data.error || `OAuth2 error ${res.status}`);
    }

    const expiresAt = new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString();
    this._cachedAccessToken = data.access_token;
    this._tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;

    if (!creds.refreshToken) {
      dataStore.updateIntegrations({
        outlook: {
          accessTokenCache: data.access_token,
          accessTokenExpiry: expiresAt
        }
      });
    }

    return data.access_token;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MICROSOFT GRAPH API — Real API calls
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Test Live Microsoft Graph API Connection
   */
  async testConnection(customCreds = null) {
    const savedCreds = this.getCredentials();
    const matchesSavedConnection = !customCreds || ['clientId', 'tenantId', 'mailboxEmail'].every(
      field => customCreds[field] === undefined || customCreds[field] === savedCreds[field]
    );
    const creds = matchesSavedConnection ? { ...savedCreds, ...customCreds } : customCreds;

    if (!creds.clientId) {
      return {
        success: false,
        error: 'Missing Azure Client ID. Configure it in Settings → Integrations.',
        code: 'MISSING_CREDENTIALS'
      };
    }

    // Check if we have any auth method
    if (!creds.refreshToken && !creds.clientSecret) {
      return {
        success: false,
        error: 'No authentication configured. Please use "Connect Outlook Account" to authenticate via Device Code Flow.',
        code: 'NO_AUTH_METHOD',
        hasRefreshToken: false,
        hasClientSecret: false
      };
    }

    try {
      const token = await this.getAccessToken(creds);

      // Probe Inbox via delegated endpoint (works for consumer accounts)
      const mailboxUrl = `https://graph.microsoft.com/v1.0/me/mailFolders/Inbox`;
      const res = await fetch(mailboxUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });

      if (res.ok) {
        const inboxData = await res.json();
        return {
          success: true,
          mailbox: creds.mailboxEmail,
          folderName: inboxData.displayName || 'Inbox',
          unreadItemCount: inboxData.unreadItemCount,
          totalItemCount: inboxData.totalItemCount,
          status: 'CONNECTED',
          authMethod: creds.refreshToken ? 'delegated' : 'client_credentials'
        };
      }

      // Try /me profile as fallback
      const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (meRes.ok) {
        const meData = await meRes.json();
        return {
          success: true,
          mailbox: meData.mail || meData.userPrincipalName || creds.mailboxEmail,
          displayName: meData.displayName,
          status: 'CONNECTED',
          note: 'Connected to Microsoft Graph. Inbox access may require additional permissions.'
        };
      }

      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        error: errData.error?.message || `Graph API error status ${res.status}`,
        code: errData.error?.code || 'GRAPH_ERROR'
      };
    } catch (err) {
      return {
        success: false,
        error: err.message,
        code: 'AUTH_FAILED'
      };
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GRAPH WEBHOOK SUBSCRIPTION — Real subscription management
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Create a Microsoft Graph webhook subscription for inbox messages
   */
  async createGraphSubscription(webhookUrl) {
    const creds = this.getCredentials();
    const token = await this.getAccessToken();

    // First, clean up any existing subscriptions for our URL
    try {
      const listRes = await fetch('https://graph.microsoft.com/v1.0/subscriptions', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (listRes.ok) {
        const listData = await listRes.json();
        for (const sub of (listData.value || [])) {
          if (sub.notificationUrl === webhookUrl) {
            console.log(`🗑️ Deleting stale subscription ${sub.id}`);
            await fetch(`https://graph.microsoft.com/v1.0/subscriptions/${sub.id}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${token}` }
            });
          }
        }
      }
    } catch (e) {
      console.warn('Warning: Could not list/clean existing subscriptions:', e.message);
    }

    // Create new subscription — max expiration for mail is 4230 minutes (~70.5 hours)
    const expirationDateTime = new Date(Date.now() + 4200 * 60 * 1000).toISOString();
    const subscriptionPayload = {
      changeType: 'created',
      notificationUrl: webhookUrl,
      resource: "me/mailFolders('SentItems')/messages",
      expirationDateTime,
      clientState: creds.clientState
    };

    console.log('📡 Creating Microsoft Graph subscription:', JSON.stringify(subscriptionPayload, null, 2));

    const res = await fetch('https://graph.microsoft.com/v1.0/subscriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(subscriptionPayload)
    });

    const data = await res.json();

    if (!res.ok) {
      const errMsg = data.error?.message || JSON.stringify(data);
      console.error('❌ Graph subscription creation failed:', errMsg);
      throw new Error(`Graph subscription error: ${errMsg}`);
    }

    console.log('✅ Microsoft Graph subscription created!');
    console.log(`   Subscription ID: ${data.id}`);
    console.log(`   Expires: ${data.expirationDateTime}`);

    // Store subscription info
    dataStore.updateConfig({
      graphSubscription: {
        id: data.id,
        resource: data.resource,
        clientState: creds.clientState,
        notificationUrl: webhookUrl,
        expirationDateTime: data.expirationDateTime,
        status: 'ACTIVE',
        lastRenewedAt: new Date().toISOString()
      }
    });

    return {
      success: true,
      subscriptionId: data.id,
      expirationDateTime: data.expirationDateTime,
      resource: data.resource
    };
  }

  /**
   * Renew an existing Graph subscription
   */
  async renewGraphSubscription(subscriptionId) {
    const token = await this.getAccessToken();
    const newExpiration = new Date(Date.now() + 4200 * 60 * 1000).toISOString();

    const res = await fetch(`https://graph.microsoft.com/v1.0/subscriptions/${subscriptionId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ expirationDateTime: newExpiration })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error?.message || `Renewal failed: ${res.status}`);
    }

    // Update stored subscription
    dataStore.updateConfig({
      graphSubscription: {
        ...dataStore.getConfig().graphSubscription,
        expirationDateTime: data.expirationDateTime,
        status: 'ACTIVE',
        lastRenewedAt: new Date().toISOString()
      }
    });

    return {
      success: true,
      subscriptionId: data.id,
      expirationDateTime: data.expirationDateTime
    };
  }

  /**
   * Fetch a specific email message from Graph API by message ID
   */
  async getEmailMessage(messageId) {
    const token = await this.getAccessToken();
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${messageId}?$select=subject,body,bodyPreview,from,receivedDateTime,conversationId`, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error?.message || `Failed to fetch message: ${res.status}`);
    }

    return await res.json();
  }

  /**
   * Fetch all binary attachments for an Outlook email message via Microsoft Graph API
   */
  async getMessageAttachments(messageId, phone = null) {
    if (!this.isConnected() || !messageId) return [];
    try {
      const token = await this.getAccessToken();
      const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/attachments`, {
        headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId"' }
      });
      if (!res.ok) {
        console.warn(`⚠️ Could not fetch attachments for ${messageId.substring(0, 15)}: ${res.status}`);
        return [];
      }
      const data = await res.json();
      const list = data.value || [];
      return list.filter(att => {
        // Filter out echo attachments from previous inbound WhatsApp messages
        if (att.isInline || att.contentId === 'patient_media_attachment') return false;
        if (att.name && (att.name.startsWith('img_wamid.') || att.name.startsWith('wa_media_') || att.name.startsWith('voice_wamid.'))) return false;
        if (!att.contentBytes) return false;
        return true;
      });
    } catch (e) {
      console.warn('⚠️ getMessageAttachments error:', e.message);
      return [];
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // WEBHOOK NOTIFICATION HANDLING
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Handle Webhook Verification Handshake or Notification payload
   */
  handleNotificationWebhook(query, body) {
    // Handshake check
    if (query.validationToken) {
      return { isValidation: true, token: query.validationToken };
    }

    const creds = this.getCredentials();
    const safeBody = body || {};
    const values = Array.isArray(safeBody.value) ? safeBody.value : [];

    const validNotifications = values.filter(item => {
      // Verify client state
      if (!item.clientState || item.clientState !== creds.clientState) {
        return false;
      }
      return true;
    });

    return {
      isValidation: false,
      notifications: validNotifications
    };
  }

  isBridgeMessage(message) {
    if (forwardedMessageIdPattern.test(message?.internetMessageId || '')) return true;
    return Array.isArray(message?.internetMessageHeaders) && message.internetMessageHeaders.some(
      header => header?.name?.toLowerCase() === WHATSAPP_FORWARD_HEADER && header.value === '1'
    );
  }

  /**
   * Clean staff reply body, strip email quote history and HTML tags
   */
  cleanReplyBody(rawBodyHtml, bodyPreview = '') {
    let fullBodyRaw = rawBodyHtml || bodyPreview || '';

    // If HTML format, convert breaklines and strip tags
    if (fullBodyRaw.toLowerCase().includes('<html') || fullBodyRaw.includes('</div>') || fullBodyRaw.includes('<p>')) {
      // Cut at Outlook Web/Desktop reply container dividers before tag stripping
      fullBodyRaw = fullBodyRaw.replace(/<div\s+id=["']divRplyFwdMsg["'][\s\S]*$/i, '');
      fullBodyRaw = fullBodyRaw.replace(/<div\s+id=["']appendonsend["'][\s\S]*$/i, '');
      fullBodyRaw = fullBodyRaw.replace(/<hr\s*\/?>/gi, '\n---\n');
      fullBodyRaw = fullBodyRaw.replace(/<br\s*\/?>/gi, '\n');
      fullBodyRaw = fullBodyRaw.replace(/<\/div>/gi, '\n');
      fullBodyRaw = fullBodyRaw.replace(/<\/p>/gi, '\n');
      fullBodyRaw = fullBodyRaw.replace(/<[^>]*>?/gm, '');

      // Decode common HTML entities
      fullBodyRaw = fullBodyRaw.replace(/&nbsp;/gi, ' ');
      fullBodyRaw = fullBodyRaw.replace(/&amp;/gi, '&');
      fullBodyRaw = fullBodyRaw.replace(/&lt;/gi, '<');
      fullBodyRaw = fullBodyRaw.replace(/&gt;/gi, '>');
      fullBodyRaw = fullBodyRaw.replace(/&quot;/gi, '"');
      fullBodyRaw = fullBodyRaw.replace(/&#39;/gi, "'");
    }

    const fullBody = fullBodyRaw.replace(/\r\n/g, '\n');

    // Split on quote divider lines
    let replyText = fullBody.split(this.quoteBoundary)[0].trim();

    // Check if replyText is only separator lines
    if (/^[\s_—–-]+$/.test(replyText)) {
      replyText = '';
    }

    // Check for bridge self-echo:
    // A message is a bridge echo ONLY IF:
    // 1. There is no human-typed reply text and the message starts with bridge markers
    // 2. OR the replyText itself is the bridge template (e.g. no quote divider was found, and the whole body is our template)
    const isTemplateMarker = (t) => {
      const s = (t || '').trim();
      return s.startsWith(WHATSAPP_PATIENT_LABEL) || s.startsWith('[WhatsApp patient]') || s.startsWith('[WA-BRIDGE]') ||
             s.startsWith('<!-- DMH-WA-INBOUND -->') ||
             s.startsWith('🏥 Deenanath Mangeshkar Hospital') ||
             s.includes('💬 PATIENT MESSAGE:') ||
             s.includes('PATIENT MESSAGE:');
    };

    const isBridgeEcho = !replyText || isTemplateMarker(replyText) || fullBody.trim().startsWith('[WA-BRIDGE]');

    return {
      replyText,
      isBridgeEcho
    };
  }

  /**
   * Parse Phone from Subject line
   */
  extractPhoneFromSubject(subject) {
    if (!subject) return null;
    // Strip RE:, FWD:, etc. prefixes and then extract phone
    const cleaned = subject.replace(/^(re|fwd?|fw):\s*/gi, '').trim();
    const match = cleaned.match(/(\d{10,15})/) || subject.match(/(\d{10,15})/);
    return match ? match[1] : null;
  }

  /**
   * Check deduplication cache
   */
  isDuplicate(messageId) {
    return this.forwardedMessageIds.has(messageId);
  }

  markAsForwarded(messageId) {
    this.forwardedMessageIds.add(messageId);
    if (this.forwardedMessageIds.size > 500) {
      const iter = this.forwardedMessageIds.values();
      this.forwardedMessageIds.delete(iter.next().value);
    }
  }

  /**
   * Check if an identical reply was already dispatched to this phone/thread in the last 120 seconds
   */
  isContentDuplicate(phone, replyText, conversationId = '') {
    const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
    const cleanBody = String(replyText || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!cleanPhone || !cleanBody) return false;

    const now = Date.now();
    const DEDUPE_WINDOW_MS = 120 * 1000;

    // Clean expired entries
    for (const [k, ts] of this._recentDispatchedReplies.entries()) {
      if (now - ts > DEDUPE_WINDOW_MS) {
        this._recentDispatchedReplies.delete(k);
      }
    }

    const phoneKey = `phone:${cleanPhone}:${cleanBody}`;
    if (this._recentDispatchedReplies.has(phoneKey)) {
      return true;
    }

    if (conversationId) {
      const convKey = `conv:${conversationId}:${cleanBody}`;
      if (this._recentDispatchedReplies.has(convKey)) {
        return true;
      }
    }

    // Also check dataStore for recent outbound messages to this phone
    try {
      const recent = dataStore.getAllMessages(cleanPhone)
        .filter(m => m.direction?.includes('Outbound') && (now - new Date(m.timestamp).getTime()) < DEDUPE_WINDOW_MS);
      if (recent.some(m => (m.messageText || '').trim().toLowerCase().replace(/\s+/g, ' ') === cleanBody)) {
        return true;
      }
    } catch (e) {}

    return false;
  }

  markContentDispatched(phone, replyText, conversationId = '') {
    const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
    const cleanBody = String(replyText || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!cleanPhone || !cleanBody) return;

    const now = Date.now();
    this._recentDispatchedReplies.set(`phone:${cleanPhone}:${cleanBody}`, now);
    if (conversationId) {
      this._recentDispatchedReplies.set(`conv:${conversationId}:${cleanBody}`, now);
    }
  }

  /**
   * Register an inbound attachment received from WhatsApp so it is never echoed back
   */
  registerInboundAttachment(phone, fileName) {
    if (!fileName) return;
    const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
    const cleanName = path.basename(fileName).toLowerCase();
    const now = Date.now();
    if (cleanPhone) {
      this._recentInboundAttachments.set(`${cleanPhone}:${cleanName}`, now);
    }
    this._recentInboundAttachments.set(`file:${cleanName}`, now);

    // Evict entries older than 30 minutes
    for (const [k, ts] of this._recentInboundAttachments.entries()) {
      if (now - ts > 30 * 60 * 1000) {
        this._recentInboundAttachments.delete(k);
      }
    }
  }

  /**
   * Check if a filename was received inbound from this patient
   */
  isInboundAttachment(phone, fileName) {
    if (!fileName) return false;
    const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
    const cleanName = path.basename(fileName).toLowerCase();
    const now = Date.now();

    if (cleanPhone) {
      const ts1 = this._recentInboundAttachments.get(`${cleanPhone}:${cleanName}`);
      if (ts1 && (now - ts1) < 30 * 60 * 1000) return true;
    }

    const ts2 = this._recentInboundAttachments.get(`file:${cleanName}`);
    if (ts2 && (now - ts2) < 30 * 60 * 1000) return true;

    return false;
  }

  staffMessageFields() {
    return 'id,isDraft,subject,body,uniqueBody,bodyPreview,hasAttachments,from,toRecipients,ccRecipients,bccRecipients,conversationId,conversationIndex,sentDateTime,internetMessageId,internetMessageHeaders';
  }

  requestMailbox(path, token) {
    return fetch(`https://graph.microsoft.com/v1.0/me/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"'
      },
      signal: AbortSignal.timeout(15_000)
    });
  }

  getStaffWhatsAppNumber(subject) {
    if (typeof subject !== 'string') return null;
    const match = subject.trim().match(/^(?:(?:re|fw|fwd)\s*:\s*)*(?:(?:WhatsApp\s+|\[DMH Patient Inquiry\]\s*))?\+?(\d{10,15})(?=$|[\s:–—-])/i);
    return match ? match[1] : null;
  }

  isStaffSelfMail(message, mailboxEmail) {
    const mailbox = mailboxEmail.trim().toLowerCase();
    const address = recipient => recipient?.emailAddress?.address?.trim().toLowerCase();
    return address(message.from) === mailbox && message.toRecipients?.length === 1
      && address(message.toRecipients[0]) === mailbox && !message.ccRecipients?.length && !message.bccRecipients?.length;
  }

  async findMatchingInboxCopies(message, token) {
    if (!message.internetMessageId) return [];
    const query = new URLSearchParams({
      '$filter': `internetMessageId eq '${message.internetMessageId.replaceAll("'", "''")}'`,
      '$select': 'id,subject,conversationId,internetMessageId,internetMessageHeaders,from,toRecipients,ccRecipients,bccRecipients'
    });
    const response = await this.requestMailbox(`mailFolders/inbox/messages?${query}`, token);
    if (!response.ok) throw new Error(`Inbox copy lookup returned ${response.status}.`);
    const { value = [] } = await response.json();
    const mailboxEmail = this.getCredentials().mailboxEmail;
    return value.filter(copy => copy.id && copy.id !== message.id
      && copy.internetMessageId === message.internetMessageId && copy.subject === message.subject
      && this.isStaffSelfMail(copy, mailboxEmail));
  }

  async moveOutlookCopy(id, destinationId, token) {
    const response = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}/move`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'IdType="ImmutableId"' },
      body: JSON.stringify({ destinationId }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok && response.status !== 404) throw new Error(`Outlook copy move returned ${response.status}.`);
  }

  async archiveStaffInboxCopy(message, token) {
    const messageId = message.internetMessageId;
    if (!messageId || this.filedOutlookCopies.has(messageId)) return;
    const copies = (await this.findMatchingInboxCopies(message, token)).filter(copy => !this.isBridgeMessage(copy));
    if (!copies.length) return;

    for (const copy of copies) await this.moveOutlookCopy(copy.id, 'archive', token);

    this.rememberFiledOutlookCopy(messageId);
  }

  rememberFiledOutlookCopy(messageId) {
    this.filedOutlookCopies.add(messageId);
    if (this.filedOutlookCopies.size > 500) {
      this.filedOutlookCopies.delete(this.filedOutlookCopies.values().next().value);
    }
  }

  async removeDuplicatePatientSentCopy(message, token) {
    const phone = this.getStaffWhatsAppNumber(message.subject);
    if (!phone || this.filedOutlookCopies.has(message.internetMessageId)
      || !forwardedMessageIdPattern.test(message.internetMessageId || '')
      || !this.isStaffSelfMail(message, this.getCredentials().mailboxEmail)) return;

    const copies = await this.findMatchingInboxCopies(message, token);
    const inboxItem = copies.find(copy => copy.conversationId === message.conversationId && this.isBridgeMessage(copy));
    if (!inboxItem) return;

    // Keep the thread anchored to the delivered copy if its Sent Items copy is moved.
    const { conversation } = dataStore.lookupConversation(phone);
    if (conversation?.outlookMessageId === message.id) {
      dataStore.updateConversation(phone, { outlookMessageId: inboxItem.id });
    }
    await this.moveOutlookCopy(message.id, 'deleteditems', token);
    this.rememberFiledOutlookCopy(message.internetMessageId);
    console.info('Filed a verified duplicate of a WhatsApp patient email.');
  }

  async findWhatsAppOutlookAnchor({ phone, outlookMessageId, outlookThreadId, request }) {
    const fields = 'id,isDraft,conversationId,subject';
    const messagePath = id => `messages/${encodeURIComponent(id)}`;
    const search = async folder => {
      const query = new URLSearchParams({
        '$search': `"subject:${phone}"`,
        '$top': '50',
        '$select': fields
      });
      const response = await request(`mailFolders/${folder}/messages?${query}`);
      if (!response.ok) throw new Error(`Could not read Outlook ${folder} for threading (${response.status}).`);
      const { value = [] } = await response.json();
      return value.filter(item => item.id && item.conversationId
        && !item.isDraft && this.extractPhoneFromSubject(item.subject) === phone);
    };

    const knownThread = outlookThreadId && !/^(AQQk-GRAPH-|AAQk-NATIVE-)/.test(outlookThreadId);
    const knownMessage = outlookMessageId && !/^(AQMk-ROOT-|AAMk-NATIVE-|fallback_)/.test(outlookMessageId);
    let anchor = null;
    if (knownMessage && knownThread) {
      const response = await request(`${messagePath(outlookMessageId)}?$select=${fields}`);
      if (response.ok) {
        const item = await response.json();
        if (!item.isDraft && item.conversationId === outlookThreadId) anchor = item;
      } else if (![400, 404].includes(response.status)) {
        throw new Error(`Could not open the existing Outlook thread (${response.status}).`);
      }
    }

    if (!anchor) {
      const inbox = await search('inbox');
      const existing = knownThread ? [...inbox, ...await search('sentitems')] : inbox;
      anchor = knownThread
        ? existing.find(item => item.conversationId === outlookThreadId)
        : inbox.find(item => (item.subject || '').includes('[DMH Patient Inquiry]'));
    }

    if (!anchor && knownThread) throw new Error('The existing Outlook thread could not be recovered.');
    return anchor;
  }

  /**
   * Use a reply draft for an existing conversation. Track new threads by the
   * immutable ID returned when creating their first draft.
   */
  async routeInboundToOutlook({ phone, name, text, hasAttachment, attachmentFileName, attachmentPath, mimeType, subject, outlookThreadId, outlookMessageId }) {
    const cleanPhone = dataStore.normalizePhone(phone);
    const opensStaffThread = outlookThreadId?.startsWith(pendingWhatsAppThreadPrefix);
    const emailSubject = opensStaffThread
      ? outlookThreadId.slice(pendingWhatsAppThreadPrefix.length)
      : subject || `[DMH Patient Inquiry] +${cleanPhone} - ${name || 'Patient'}`;
    const mailboxEmail = this.getCredentials().mailboxEmail;
    if (!mailboxEmail) return { success: false, error: 'No Outlook mailbox is configured.' };

    try {
      const token = await this.getAccessToken();
      const request = (path, method = 'GET', content) => fetch(`https://graph.microsoft.com/v1.0/me/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Prefer: 'IdType="ImmutableId"',
          ...(content === undefined ? {} : { 'Content-Type': 'application/json' })
        },
        body: content === undefined ? undefined : JSON.stringify(content),
        signal: AbortSignal.timeout(15_000)
      });
      const anchor = opensStaffThread ? null : await this.findWhatsAppOutlookAnchor({
        phone: cleanPhone, outlookMessageId, outlookThreadId, request
      });
      const message = {
        body: { contentType: 'text', content: text ?? '' },
        toRecipients: [{ emailAddress: { address: mailboxEmail } }],
        ccRecipients: [],
        bccRecipients: []
      };
      let attachment;
      if (hasAttachment) {
        attachment = {
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: attachmentFileName || 'WhatsApp attachment',
          contentType: mimeType || 'application/octet-stream',
          isInline: false,
          contentBytes: fs.readFileSync(attachmentPath).toString('base64')
        };
      }

      const response = anchor
        ? await request(`messages/${encodeURIComponent(anchor.id)}/createReply`, 'POST')
        : await request('messages', 'POST', {
          ...message,
          subject: emailSubject,
          internetMessageHeaders: [{ name: WHATSAPP_FORWARD_HEADER, value: '1' }],
          ...(attachment ? { attachments: [attachment] } : {})
        });
      if (!response.ok) throw new Error(`Could not create the Outlook draft (${response.status}).`);
      const draft = await response.json();
      if (!draft.id || !draft.conversationId || (anchor && draft.conversationId !== anchor.conversationId)) {
        throw new Error('Outlook returned a draft outside the expected conversation.');
      }

      const draftPath = `messages/${encodeURIComponent(draft.id)}`;
      const updated = await request(draftPath, 'PATCH', {
        ...message,
        internetMessageId: `<dmh-wa-${crypto.randomUUID()}@dmhwhatsapp.duckdns.org>`
      });
      if (!updated.ok) throw new Error(`Could not update the Outlook draft (${updated.status}).`);

      if (anchor && attachment) {
        const attached = await request(`${draftPath}/attachments`, 'POST', attachment);
        if (!attached.ok) throw new Error(`Could not attach the file to the Outlook reply (${attached.status}).`);
      }

      this.markAsForwarded(draft.id);
      const sent = await request(`${draftPath}/send`, 'POST');
      if (!sent.ok) throw new Error(`Outlook rejected the draft (${sent.status}).`);

      return {
        success: true,
        mode: anchor ? 'in_thread_reply' : 'root_message',
        outlookMessageId: anchor?.id || draft.id,
        outlookThreadId: anchor?.conversationId || draft.conversationId,
        live: true
      };
    } catch (error) {
      console.warn('WhatsApp to Outlook delivery failed:', error.message);
      return { success: false, live: false, error: error.message };
    }
  }

  /**
   * Watch the connected mailbox Sent Items for staff messages
   */
  startPollingWorker(broadcastFn, { phone, after = Date.now() } = {}) {
    if (this._pollerInterval) return;
    this._broadcastFn = broadcastFn;
    this.staffPollingOptions = { phone, after };
    console.log('📬 Starting Outlook Background Reply Poller (every 15s)...');
    this._pollerInterval = setInterval(() => this.pollForReplies(), 15000);
    // Initial poll after 6 seconds
    setTimeout(() => this.pollForReplies(), 6000);
  }

  stopPollingWorker() {
    if (this._pollerInterval) {
      clearInterval(this._pollerInterval);
      this._pollerInterval = null;
    }
  }

  async pollForReplies() {
    if (this.pollingWhatsAppSentItems || !this.isConnected()) return;
    this.pollingWhatsAppSentItems = true;

    try {
      const token = await this.getAccessToken();
      const phone = this.staffPollingOptions?.phone;
      const staffAfter = this.staffPollingOptions?.after ?? Date.now() - 6 * 60 * 60 * 1000;
      const after = new Date(Math.min(staffAfter, Date.now() - 30 * 60 * 1000)).toISOString();
      const query = new URLSearchParams({
        '$top': '30',
        '$orderby': 'sentDateTime desc',
        '$select': this.staffMessageFields(),
        '$filter': `sentDateTime ge ${after}${phone ? ` and contains(subject,'${phone}')` : ''}`
      });
      const response = await this.requestMailbox(`mailFolders/sentitems/messages?${query}`, token);
      if (!response.ok) throw new Error(`Outlook Sent Items read returned ${response.status}.`);
      const { value = [] } = await response.json();
      for (const message of value.reverse()) {
        if (phone && this.getStaffWhatsAppNumber(message.subject) !== phone) continue;
        try {
          if (this.isBridgeMessage(message)) {
            await this.removeDuplicatePatientSentCopy(message, token);
          } else if (await this.processOutlookReplyMessage(message)) {
            await this.archiveStaffInboxCopy(message, token);
          }
        } catch (error) {
          console.warn('The Outlook message copy could not be filed:', error.message);
        }
      }
    } catch (error) {
      console.warn('Outlook WhatsApp Sent Items polling failed:', error.message);
    } finally {
      this.pollingWhatsAppSentItems = false;
    }
  }

  async processOutlookReplyMessage(msg, broadcastFn = this._broadcastFn) {
    if (!msg?.id || msg.isDraft || this.isBridgeMessage(msg)) return false;

    const options = this.staffPollingOptions || {};
    const mailboxEmail = this.getCredentials().mailboxEmail;
    const phone = this.getStaffWhatsAppNumber(msg.subject);
    const sentAt = Date.parse(msg.sentDateTime || '');
    if (!phone || !Number.isFinite(sentAt)
      || sentAt < (options.after ?? Date.now() - 6 * 60 * 60 * 1000)
      || (options.phone && phone !== options.phone)
      || !this.isStaffSelfMail(msg, mailboxEmail)) return false;

    const logged = dataStore.getAllMessages(phone).find(row =>
      row.direction?.includes('Outbound') && row.outlookMessageId === msg.id);
    if (logged) return logged.deliveryStatus === 'sent';
    if (this.isDuplicate(msg.id)) return false;

    const rawBody = msg.uniqueBody?.content || msg.body?.content || msg.bodyPreview || '';
    const { replyText, isBridgeEcho } = this.cleanReplyBody(rawBody, msg.bodyPreview);
    if (isBridgeEcho && (replyText || !msg.hasAttachments)) return false;
    if (!replyText && !msg.hasAttachments) return false;

    const startsConversation = !/^(re|fw|fwd)\s*:/i.test(msg.subject.trim())
      && (!msg.conversationIndex || Buffer.from(msg.conversationIndex, 'base64').length <= 22);
    this.markAsForwarded(msg.id);
    const traceId = auditLogger.startTrace('outlook_outbound', `Doctor Outlook Reply: +${phone}`, msg);

    try {
      auditLogger.addStep(traceId, 'Clean Reply Text', 'OK', { phone, replyText: replyText.substring(0, 100) });

      const attachments = msg.hasAttachments ? await this.getMessageAttachments(msg.id, phone) : [];
      if (msg.hasAttachments && !attachments.length && !replyText) return false;
      const deliveries = [];
      let firstArchivedAttachment;
      if (attachments.length) {
        for (const [index, attachment] of attachments.entries()) {
          const buffer = Buffer.from(attachment.contentBytes, 'base64');
          const { filename: archiveName, filePath } = await archiveBuffer('outlook:' + crypto.randomUUID(),
            attachmentName(attachment.name), buffer);
          const caption = index === 0 ? replyText : '';
          const result = await whatsappService.sendMediaAttachment({
            to: phone, filePath, buffer, mimeType: attachment.contentType, filename: archiveName, caption
          }).catch(error => ({ success: false, error: error.message }));
          deliveries.push(result);
          if (result.success && !result.simulated) {
            const mediaType = result.mediaCategory || 'document';
            firstArchivedAttachment ??= { filename: archiveName, mediaType };
            dataStore.logOutboundMedia({
              phone, name: mailboxEmail, mediaType,
              filename: archiveName, caption, mimeType: attachment.contentType,
              outlookMessageId: msg.id
            });
          }
        }
      } else {
        deliveries.push(await whatsappService.sendMessage({ to: phone, text: replyText, skipContentDedupe: true }));
      }

      const live = deliveries.length > 0 && deliveries.every(result => result.success && !result.simulated);
      const waSendResult = deliveries.at(-1);
      auditLogger.addStep(traceId, 'Send WhatsApp Message', live ? 'OK' : 'FAILED', { deliveries });
      const outboundMsg = dataStore.logOutboundMessage({
        phone,
        messageText: replyText || `[Attached: ${attachments.map(item => item.name).join(', ')}]`,
        handledBy: mailboxEmail,
        outlookMessageId: msg.id,
        conversationId: msg.conversationId || '',
        mediaType: firstArchivedAttachment?.mediaType || (attachments.length ? 'document' : 'text'),
        mediaFilename: firstArchivedAttachment?.filename || '',
        deliveryStatus: live ? 'sent' : 'failed'
      });

      if (live && startsConversation && msg.conversationId) {
        const anchor = {
          outlookThreadId: msg.conversationId,
          outlookMessageId: msg.id
        };
        if (!dataStore.updateConversation(phone, anchor)) {
          dataStore.createConversation({ phone, ...anchor });
        }
      }
      broadcastFn?.('outbound_message', {
        phone,
        message: outboundMsg,
        conversation: dataStore.lookupConversation(phone).conversation
      });

      const trace = auditLogger.finishTrace(traceId, live ? 'SUCCESS' : 'ERROR', {
        phone,
        messageId: outboundMsg.id,
        waMessageId: waSendResult.messageId
      });
      broadcastFn?.('automation_trace', trace);
      console.info('Outlook to WhatsApp text delivery:', live ? 'accepted' : 'failed');
      return live;
    } catch (err) {
      console.error(`❌ Error forwarding Outlook reply to WhatsApp:`, err);
      auditLogger.finishTrace(traceId, 'ERROR', null, err);
    }
  }

  /**
   * Check if Outlook is fully connected (has valid auth)
   */
  isConnected() {
    const creds = this.getCredentials();
    return Boolean(creds.mailboxEmail && (creds.refreshToken || (creds.clientId && creds.clientSecret)));
  }
}

export const outlookService = new OutlookService();

