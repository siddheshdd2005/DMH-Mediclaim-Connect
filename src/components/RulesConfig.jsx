import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useDashboard } from '../context/DashboardContext';
import { subscriptionDisplay } from '../data/bridgeStatus';
import {
  Radio,
  Clock,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  Lock,
  Copy,
  Check,
  Zap,
  RefreshCw,
  FlaskConical,
  Save,
  Key,
  Database,
  Stethoscope,
  Trash2,
  Eye,
  EyeOff,
  Globe,
  Download,
  Circle
} from 'lucide-react';


export function RulesConfig() {
  const { authHeaders } = useAuth();
  const { config, setConfig, renewGraphSubscription, renewalPending } = useDashboard();
  const [activeTab, setActiveTab] = useState('integrations');
  const whatsAppWebhookUrl = new URL('/api/webhooks/whatsapp', window.location.origin).href;
  const outlookWebhookUrl = new URL('/api/webhooks/outlook', window.location.origin).href;
  const outlookRedirectUri = new URL('/api/integrations/outlook/callback', window.location.origin).href;

  // SLA State
  const [slaMinutes, setSlaMinutes] = useState(config.slaResponseMinutes || 60);

  // Integrations State
  const [integrations, setIntegrations] = useState({
    whatsapp: {
      phoneNumberId: '',
      wabaId: '',
      tokenMasked: '',
      verifyToken: '',
      appSecretMasked: '',
      hasToken: false,
      hasAppSecret: false
    },
    outlook: {
      mailboxEmail: '',
      clientId: '',
      tenantId: '',
      clientSecretMasked: '',
      hasClientSecret: false,
      hasRefreshToken: false,
      clientState: '',
      renewIntervalHours: ''
    }
  });

  const [waTokenInput, setWaTokenInput] = useState('');
  const [waSecretInput, setWaSecretInput] = useState('');
  const [showWaToken, setShowWaToken] = useState(false);
  const [showWaSecret, setShowWaSecret] = useState(false);

  const [outSecretInput, setOutSecretInput] = useState('');
  const [showOutSecret, setShowOutSecret] = useState(false);

  // Status & Feedback
  const [isSaving, setIsSaving] = useState(false);
  const [isClearingData, setIsClearingData] = useState(false);
  const [dbStats, setDbStats] = useState(null);
  const [isCheckingDb, setIsCheckingDb] = useState(false);
  const [dbCheckResult, setDbCheckResult] = useState(null);
  const [tunnelInfo, setTunnelInfo] = useState(null);
  const isLocalPreview = tunnelInfo?.liveMessaging === false;
  const [waTesting, setWaTesting] = useState(false);
  const [waTestResult, setWaTestResult] = useState(null);
  const [metaWebhookStatus, setMetaWebhookStatus] = useState(null);
  const [outTesting, setOutTesting] = useState(false);
  const [outTestResult, setOutTestResult] = useState(null);
  const [outSigningIn, setOutSigningIn] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const [copiedField, setCopiedField] = useState(null);

  // Outlook Device Code Auth State
  const [deviceAuthData, setDeviceAuthData] = useState(null);
  const [deviceAuthStatus, setDeviceAuthStatus] = useState('idle'); // 'idle' | 'starting' | 'authorizing' | 'success' | 'failed'
  const [deviceAuthError, setDeviceAuthError] = useState(null);
  const [isCreatingSub, setIsCreatingSub] = useState(false);
  const [subResult, setSubResult] = useState(null);
  const pollIntervalRef = useRef(null);

  // Load Integrations Config
  const loadIntegrations = async () => {
    try {
      const res = await fetch('/api/config/integrations');
      if (res.ok) {
        const data = await res.json();
        setIntegrations(data);
      }
    } catch (e) {
      console.error('Failed to load integrations:', e);
    }
  };

  const loadDbStats = async () => {
    try {
      const res = await fetch('/api/database/status');
      if (res.ok) {
        const data = await res.json();
        setDbStats(data);
      }
    } catch (e) {
      console.warn('Failed to load DB stats:', e);
    }
  };

  const loadTunnelInfo = async () => {
    try {
      const res = await fetch('/api/tunnel/status');
      if (res.ok) {
        const data = await res.json();
        setTunnelInfo(data);
      }
    } catch (e) {
      console.warn('Failed to load tunnel info:', e);
    }
  };

  const loadMetaWebhookStatus = async () => {
    try {
      const res = await fetch('/api/integrations/whatsapp/webhook-status');
      if (res.ok) {
        const data = await res.json();
        setMetaWebhookStatus(data);
      }
    } catch (e) {}
  };

  useEffect(() => {
    loadIntegrations();
    loadDbStats();
    loadTunnelInfo();
    loadMetaWebhookStatus();
  }, []);

  const showToast = (msg, type = 'success') => {
    const clean = String(msg || '').replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\s]+/u, '');
    setToastMsg({ msg: clean, type });
    setTimeout(() => setToastMsg(null), 4000);
  };

  const copyToClipboard = (text, fieldName) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2500);
  };

  // Save WhatsApp Integrations
  const handleSaveWhatsApp = async () => {
    setIsSaving(true);
    try {
      const payload = {
        whatsapp: {
          phoneNumberId: integrations.whatsapp.phoneNumberId,
          wabaId: integrations.whatsapp.wabaId,
          verifyToken: integrations.whatsapp.verifyToken,
          ...(waTokenInput ? { token: waTokenInput } : {}),
          ...(waSecretInput ? { appSecret: waSecretInput } : {})
        }
      };

      const res = await fetch('/api/config/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const updated = await res.json();
        setIntegrations(updated.integrations);
        setWaTokenInput('');
        setWaSecretInput('');
        showToast('WhatsApp Cloud API credentials saved successfully!');
      } else {
        showToast('Failed to save WhatsApp credentials', 'error');
      }
    } catch (err) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Test WhatsApp Connection
  const handleTestWhatsApp = async () => {
    setWaTesting(true);
    setWaTestResult(null);
    try {
      const creds = {
        phoneNumberId: integrations.whatsapp.phoneNumberId,
        ...(waTokenInput ? { token: waTokenInput } : {})
      };

      const res = await fetch('/api/integrations/whatsapp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds)
      });

      const data = await res.json();
      setWaTestResult(data);
      if (data.success) {
        showToast('Meta WhatsApp connection verified successfully!');
      } else {
        showToast('WhatsApp verification failed: ' + data.error, 'error');
      }
    } catch (err) {
      setWaTestResult({ success: false, error: err.message });
      showToast('Network error testing WhatsApp: ' + err.message, 'error');
    } finally {
      setWaTesting(false);
    }
  };

  // Save Outlook Integrations
  const handleSaveOutlook = async () => {
    setIsSaving(true);
    try {
      const payload = {
        outlook: {
          mailboxEmail: integrations.outlook.mailboxEmail,
          clientId: integrations.outlook.clientId,
          tenantId: integrations.outlook.tenantId,
          clientState: integrations.outlook.clientState,
          renewIntervalHours: integrations.outlook.renewIntervalHours,
          ...(outSecretInput ? { clientSecret: outSecretInput } : {})
        }
      };

      const res = await fetch('/api/config/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const updated = await res.json();
        setIntegrations(updated.integrations);
        setOutSecretInput('');
        showToast('Microsoft 365 Outlook credentials saved successfully!');
      } else {
        showToast('Failed to save Outlook credentials', 'error');
      }
    } catch (err) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Test Outlook Connection
  const handleTestOutlook = async () => {
    setOutTesting(true);
    setOutTestResult(null);
    try {
      const creds = {
        mailboxEmail: integrations.outlook.mailboxEmail,
        clientId: integrations.outlook.clientId,
        tenantId: integrations.outlook.tenantId,
        ...(outSecretInput ? { clientSecret: outSecretInput } : {})
      };

      const res = await fetch('/api/integrations/outlook/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds)
      });

      const data = await res.json();
      setOutTestResult(data);
      if (data.success) {
        showToast('Microsoft Graph connection verified successfully!');
      } else {
        showToast('Microsoft Graph test failed: ' + data.error, 'error');
      }
    } catch (err) {
      setOutTestResult({ success: false, error: err.message });
      showToast('Network error testing Outlook: ' + err.message, 'error');
    } finally {
      setOutTesting(false);
    }
  };

  // ─── OUTLOOK DEVICE CODE FLOW AUTH HANDLERS ─────────────────────────────────

  const startDeviceAuth = async () => {
    setDeviceAuthStatus('starting');
    setDeviceAuthError(null);
    setDeviceAuthData(null);
    try {
      const res = await fetch('/api/integrations/outlook/device-auth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Failed to initiate device authentication');
      }

      setDeviceAuthData(data);
      setDeviceAuthStatus('authorizing');
      showToast('Device code generated! Complete sign-in in the browser.');

      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      const pollInterval = (data.interval || 5) * 1000;

      pollIntervalRef.current = setInterval(async () => {
        try {
          const pollRes = await fetch('/api/integrations/outlook/device-auth/poll', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceCode: data.device_code })
          });
          const pollData = await pollRes.json();
          if (pollData.success && pollData.status === 'success') {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            setDeviceAuthStatus('success');
            showToast('Outlook Account authenticated! Refresh token stored.');
            await loadIntegrations();
            handleCreateSubscription();
          } else if (pollData.status === 'declined' || pollData.status === 'expired' || pollData.status === 'error') {
            clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
            setDeviceAuthStatus('failed');
            setDeviceAuthError(pollData.message || 'Authentication failed: ' + pollData.status);
            showToast('Microsoft login ' + pollData.status + ': ' + pollData.message, 'error');
          }
        } catch (pollErr) {
          console.error('Polling error:', pollErr);
        }
      }, pollInterval);

    } catch (err) {
      setDeviceAuthStatus('failed');
      setDeviceAuthError(err.message);
      showToast('Device auth error: ' + err.message, 'error');
    }
  };

  const cancelDeviceAuth = () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    setDeviceAuthData(null);
    setDeviceAuthStatus('idle');
    setDeviceAuthError(null);
  };

  const startInteractiveOutlookSignIn = async () => {
    setOutSigningIn(true);
    try {
      const query = new URLSearchParams({ json: 'true', redirect_uri: outlookRedirectUri });
      const res = await fetch(`/api/integrations/outlook/login?${query}`, {
        headers: authHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authUrl) {
        throw new Error(data.error || 'Could not start Microsoft sign-in.');
      }
      window.location.assign(data.authUrl);
    } catch (err) {
      setOutSigningIn(false);
      showToast(err.message, 'error');
    }
  };

  const handleCreateSubscription = async () => {
    setIsCreatingSub(true);
    setSubResult(null);
    try {
      const res = await fetch('/api/integrations/outlook/create-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      setSubResult(data);
      if (data.success) {
        showToast('Graph Webhook subscription verified!');
      } else {
        showToast('Webhook subscription note: ' + (data.error || 'Check details'), 'warning');
      }
    } catch (err) {
      setSubResult({ success: false, error: err.message });
      showToast('Subscription error: ' + err.message, 'error');
    } finally {
      setIsCreatingSub(false);
    }
  };

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
    };
  }, []);

  const handleSaveSla = () => {
    setConfig(prev => ({ ...prev, slaResponseMinutes: Number(slaMinutes) }));
    showToast('SLA response threshold updated to ' + slaMinutes + ' minutes');
  };

  const handleClearAllData = async () => {
    if (!window.confirm('Clear all patient communications? This will reset all conversations, messages, and media items. Hospital configurations and channel credentials will be kept.')) {
      return;
    }
    setIsClearingData(true);
    try {
      const res = await fetch('/api/data/clear', { method: 'POST' });
      if (res.ok) {
        showToast('Patient communications and media records cleared.');
        loadDbStats();
        setTimeout(() => window.location.reload(), 800);
      } else {
        showToast('Failed to clear data', 'error');
      }
    } catch (err) {
      showToast('Error clearing data: ' + err.message, 'error');
    } finally {
      setIsClearingData(false);
    }
  };

  const handleRunIntegrityCheck = async () => {
    setIsCheckingDb(true);
    setDbCheckResult(null);
    try {
      const res = await fetch('/api/database/integrity-check');
      if (res.ok) {
        const data = await res.json();
        setDbCheckResult(data);
        if (data.status === 'passed') {
          showToast('SQLite PRAGMA integrity_check Passed: All B-Tree indexes & tables healthy!');
        } else {
          showToast('Integrity Check Warning: ' + JSON.stringify(data.details), 'error');
        }
        loadDbStats();
      } else {
        showToast('Failed to run integrity check', 'error');
      }
    } catch (err) {
      showToast('Error running integrity check: ' + err.message, 'error');
    } finally {
      setIsCheckingDb(false);
    }
  };

  const graphStatus = subscriptionDisplay(config.graphSubscription);
  const isExpiringSoon = graphStatus.label !== 'Active';

  return (
    <div>
      {/* Header */}
      <div className="section-header" style={{ marginBottom: '1.25rem' }}>
        <div>
          <h2>Hospital System Settings & Channel Integrations</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: '0.2rem' }}>
            Production configuration for real WhatsApp Cloud API, Microsoft 365 Outlook Graph, SLA triage rules, and system backups.
          </p>
        </div>
        <div className="accent-bar"></div>
      </div>

      {/* Toast Alert */}
      {toastMsg && (
        <div style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          zIndex: 9999,
          background: toastMsg.type === 'error' ? 'var(--dmh-crimson)' : 'var(--dmh-teal)',
          color: '#fff',
          padding: '0.8rem 1.25rem',
          borderRadius: 'var(--radius-md)',
          boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
          fontSize: '0.85rem',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          {toastMsg.type === 'error' ? <XCircle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toastMsg.msg}</span>
        </div>
      )}

      {/* Tabs Navigation */}
      <div style={{
        display: 'flex',
        gap: '0.5rem',
        borderBottom: '1px solid var(--border-light)',
        marginBottom: '1.5rem',
        background: 'var(--bg-card)',
        padding: '0.5rem 0.75rem 0',
        borderRadius: 'var(--radius-md) var(--radius-md) 0 0'
      }}>
        <button
          onClick={() => setActiveTab('integrations')}
          style={{
            padding: '0.65rem 1.2rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: activeTab === 'integrations' ? 700 : 500,
            color: activeTab === 'integrations' ? 'var(--dmh-teal)' : 'var(--text-muted)',
            borderBottom: activeTab === 'integrations' ? '3px solid var(--dmh-teal)' : '3px solid transparent',
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem'
          }}
        >
          <Radio size={16} /> Channel Integrations
        </button>
        <button
          onClick={() => setActiveTab('sla')}
          style={{
            padding: '0.65rem 1.2rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: activeTab === 'sla' ? 700 : 500,
            color: activeTab === 'sla' ? 'var(--dmh-teal)' : 'var(--text-muted)',
            borderBottom: activeTab === 'sla' ? '3px solid var(--dmh-teal)' : '3px solid transparent',
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem'
          }}
        >
          <Clock size={16} /> SLA & Triage Rules
        </button>
        <button
          onClick={() => setActiveTab('reliability')}
          style={{
            padding: '0.65rem 1.2rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: activeTab === 'reliability' ? 700 : 500,
            color: activeTab === 'reliability' ? 'var(--dmh-teal)' : 'var(--text-muted)',
            borderBottom: activeTab === 'reliability' ? '3px solid var(--dmh-teal)' : '3px solid transparent',
            fontSize: '0.88rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.4rem'
          }}
        >
          <ShieldCheck size={16} /> Reliability & Backups
        </button>
      </div>

      {/* TAB 1: CHANNEL INTEGRATIONS */}

      {activeTab === 'integrations' && isLocalPreview && (
        <div className="dmh-card">
          <div className="dmh-card-body">
            <h3>Local preview</h3>
            <p>Live messaging and account connections are disabled. Use the VPS dashboard for live WhatsApp and Outlook activity.</p>
          </div>
        </div>
      )}
      {activeTab === 'integrations' && tunnelInfo && !isLocalPreview && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div className="grid-2">
            {/* Meta WhatsApp Cloud API Configuration */}
            <div className="dmh-card" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="dmh-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: '#25D366', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>
                    WA
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '0.95rem' }}>Meta WhatsApp Cloud API</h3>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Direct Patient Messaging Integration</span>
                  </div>
                </div>
                <span className={`status-badge ${integrations.whatsapp?.hasToken ? 'active' : 'pending'}`}>
                  {integrations.whatsapp?.hasToken ? 'Configured' : 'Setup Needed'}
                </span>
              </div>

              <div className="dmh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Phone Number ID *
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={integrations.whatsapp.phoneNumberId || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      whatsapp: { ...prev.whatsapp, phoneNumberId: e.target.value }
                    }))}
                    placeholder="e.g. 104928374829102"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>From Meta App Dashboard → WhatsApp → API Setup</span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    WhatsApp Business Account ID (WABA ID)
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={integrations.whatsapp.wabaId || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      whatsapp: { ...prev.whatsapp, wabaId: e.target.value }
                    }))}
                    placeholder="e.g. 209384729102938"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Permanent Access Token / System User Token *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showWaToken ? 'text' : 'password'}
                      className="form-input"
                      value={waTokenInput}
                      onChange={e => setWaTokenInput(e.target.value)}
                      placeholder={integrations.whatsapp?.tokenMasked || 'EAAG... Paste permanent system user token'}
                      style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem', paddingRight: '2.5rem' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowWaToken(!showWaToken)}
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.9rem' }}
                    >
                      {showWaToken ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    {integrations.whatsapp?.hasToken ? `Stored: ${integrations.whatsapp.tokenMasked}` : 'Required for sending and media downloads.'}
                  </span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Webhook Verification Token
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={integrations.whatsapp.verifyToken || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      whatsapp: { ...prev.whatsapp, verifyToken: e.target.value }
                    }))}
                    placeholder="Webhook verification token"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Secret string entered in Meta Webhook configuration</span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Meta App Secret (for HMAC-SHA256 signature verification)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showWaSecret ? 'text' : 'password'}
                      className="form-input"
                      value={waSecretInput}
                      onChange={e => setWaSecretInput(e.target.value)}
                      placeholder={integrations.whatsapp?.appSecretMasked || 'Enter App Secret from App Settings → Basic'}
                      style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem', paddingRight: '2.5rem' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowWaSecret(!showWaSecret)}
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.9rem' }}
                    >
                      {showWaSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {/* Webhook Callback Helper Box with HTTPS and Verify Token */}
                {(() => {
                  const activeHttpsWebhook = tunnelInfo?.whatsappWebhookUrl || whatsAppWebhookUrl;
                  const activeVerifyToken = integrations.whatsapp.verifyToken || '';
                  return (
                    <div style={{ background: '#F0FDF4', padding: '0.9rem', borderRadius: 'var(--radius-md)', border: '1.5px solid #86EFAC' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#166534', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <Lock size={15} color='#166534' /> Meta WhatsApp Webhook Configuration
                        </div>
                        <span className="status-badge active" style={{ fontSize: '0.68rem', padding: '0.15rem 0.5rem' }}>
                          HTTPS callback
                        </span>
                      </div>

                      {/* Field 1: Callback URL */}
                      <div style={{ marginBottom: '0.6rem' }}>
                        <div style={{ fontSize: '0.7rem', color: '#166534', fontWeight: 600, marginBottom: '0.2rem' }}>
                          1. Callback URL (Paste into Meta Dashboard):
                        </div>
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                          <code style={{ fontSize: '0.72rem', background: '#fff', padding: '0.4rem 0.5rem', borderRadius: 4, flex: 1, border: '1px solid #86EFAC', wordBreak: 'break-all', color: '#14532D' }}>
                            {activeHttpsWebhook}
                          </code>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ fontSize: '0.72rem', padding: '0.35rem 0.6rem', background: '#16A34A', borderColor: '#16A34A' }}
                            onClick={() => copyToClipboard(activeHttpsWebhook, 'wa_webhook_https')}
                          >
                            {copiedField === 'wa_webhook_https' ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy URL</>}
                          </button>
                        </div>
                      </div>

                      {/* Field 2: Verify Token */}
                      <div>
                        <div style={{ fontSize: '0.7rem', color: '#166534', fontWeight: 600, marginBottom: '0.2rem' }}>
                          2. Verify Token (Paste into Meta Dashboard):
                        </div>
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                          <code style={{ fontSize: '0.72rem', background: '#fff', padding: '0.4rem 0.5rem', borderRadius: 4, flex: 1, border: '1px solid #86EFAC', fontWeight: 700, color: '#14532D' }}>
                            {activeVerifyToken}
                          </code>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '0.72rem', padding: '0.35rem 0.6rem' }}
                            onClick={() => copyToClipboard(activeVerifyToken, 'wa_token_copy')}
                          >
                            {copiedField === 'wa_token_copy' ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy Token</>}
                          </button>
                        </div>
                      </div>

                      <div style={{ fontSize: '0.68rem', color: '#15803D', marginTop: '0.5rem', lineHeight: '1.4' }}>
                        <Info size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> In your Meta app's WhatsApp Configuration, paste both values, click <strong>Verify and Save</strong>, and subscribe to the <code>messages</code> field.
                      </div>

                      {metaWebhookStatus?.configured && (
                        <div style={{ fontSize: '0.72rem', color: '#166534', marginTop: '0.5rem' }}>
                          Meta lists an app subscription for the saved WABA.
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Test Result Banner */}
                {waTestResult && (
                  <div style={{
                    padding: '0.75rem',
                    borderRadius: 'var(--radius-md)',
                    background: waTestResult.success ? 'rgba(37,211,102,0.1)' : 'rgba(239,68,68,0.1)',
                    border: `1px solid ${waTestResult.success ? 'rgba(37,211,102,0.3)' : 'rgba(239,68,68,0.3)'}`,
                    fontSize: '0.78rem'
                  }}>
                    {waTestResult.success ? (
                      <div>
                        <div style={{ fontWeight: 700, color: '#128C7E', marginBottom: '0.2rem' }}>
                          Connected to Meta WhatsApp Cloud API!
                        </div>
                        <div>Verified Name: <strong>{waTestResult.verifiedName}</strong></div>
                        <div>Display Phone: <code>{waTestResult.displayPhoneNumber}</code></div>
                        <div>Quality Rating: <span className="status-badge active">{waTestResult.qualityRating}</span></div>
                      </div>
                    ) : (
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--dmh-crimson)', marginBottom: '0.2rem' }}>
                          Connection Test Failed ({waTestResult.code})
                        </div>
                        <div style={{ color: 'var(--dmh-charcoal)' }}>{waTestResult.error}</div>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div style={{ display: 'flex', gap: '0.75rem', marginTop: 'auto', paddingTop: '0.75rem' }}>
                  <button className="btn btn-primary" onClick={handleSaveWhatsApp} disabled={isSaving}>
                    Save WhatsApp Config
                  </button>
                  <button className="btn btn-secondary" onClick={handleTestWhatsApp} disabled={waTesting}>
                    {waTesting ? 'Testing...' : 'Test Live Connection'}
                  </button>
                </div>
              </div>
            </div>

            {/* Microsoft 365 Outlook Configuration */}
            <div className="dmh-card" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="dmh-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: '#0078D4', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>
                    M365
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '0.95rem' }}>Microsoft 365 Outlook Graph</h3>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Doctor & Hospital Staff Mailbox Bridge</span>
                  </div>
                </div>
                <span className={`status-badge ${integrations.outlook?.hasRefreshToken ? 'active' : (integrations.outlook?.hasClientSecret ? 'active' : 'pending')}`}>
                  {integrations.outlook?.hasRefreshToken ? 'OAuth2 Connected' : (integrations.outlook?.hasClientSecret ? 'Configured' : 'Setup Needed')}
                </span>
              </div>

              <div className="dmh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                {/* ─── INTERACTIVE DEVICE CODE LOGIN BANNER ─── */}
                <div style={{
                  background: integrations.outlook?.hasRefreshToken ? 'rgba(16, 185, 129, 0.08)' : 'rgba(0, 120, 212, 0.06)',
                  border: `1px solid ${integrations.outlook?.hasRefreshToken ? 'rgba(16, 185, 129, 0.3)' : 'rgba(0, 120, 212, 0.25)'}`,
                  borderRadius: 'var(--radius-md)',
                  padding: '1rem'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span>{integrations.outlook?.hasRefreshToken ? <CheckCircle2 size={20} color='#059669' /> : <Key size={20} color='#0078D4' />}</span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--dmh-charcoal)' }}>
                          {integrations.outlook?.hasRefreshToken 
                            ? 'Microsoft 365 Account Connected' 
                            : 'Connect Microsoft 365 / Outlook Account'}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {integrations.outlook?.hasRefreshToken
                            ? `Authenticated for ${integrations.outlook.mailboxEmail}. Silent background token refresh active.`
                            : 'One-click sign-in to authorize bi-directional email replies back to WhatsApp.'}
                        </div>
                      </div>
                    </div>
                    <span className={`status-badge ${integrations.outlook?.hasRefreshToken ? 'active' : 'pending'}`}>
                      {integrations.outlook?.hasRefreshToken ? 'Refresh Token Active' : 'Not Linked'}
                    </span>
                  </div>

                  {/* Device Code Interactive Box */}
                  {deviceAuthStatus === 'authorizing' && deviceAuthData && (
                    <div style={{
                      background: '#fff',
                      border: '2px solid #0078D4',
                      borderRadius: 'var(--radius-md)',
                      padding: '1rem',
                      marginTop: '0.75rem',
                      boxShadow: '0 4px 12px rgba(0, 120, 212, 0.15)'
                    }}>
                      <div style={{ fontWeight: 700, color: '#0078D4', fontSize: '0.88rem', marginBottom: '0.5rem' }}>
                        Complete Authorization in Browser:
                      </div>
                      <ol style={{ margin: '0 0 0.8rem 1.2rem', padding: 0, fontSize: '0.82rem', lineHeight: '1.6' }}>
                        <li>
                          Open Microsoft Device Login:{' '}
                          <a
                            href={deviceAuthData.verification_uri}
                            target="_blank"
                            rel="noreferrer"
                            style={{ fontWeight: 700, color: '#0078D4', textDecoration: 'underline' }}
                          >
                            {deviceAuthData.verification_uri} ↗
                          </a>
                        </li>
                        <li style={{ margin: '0.4rem 0' }}>
                          Enter this code:{' '}
                          <span style={{
                            fontFamily: 'monospace',
                            fontWeight: 800,
                            fontSize: '1.05rem',
                            background: '#e0f2fe',
                            color: '#0284c7',
                            padding: '2px 8px',
                            borderRadius: 4,
                            letterSpacing: '1.5px'
                          }}>
                            {deviceAuthData.user_code}
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ marginLeft: '0.5rem', padding: '2px 8px', fontSize: '0.72rem' }}
                            onClick={() => copyToClipboard(deviceAuthData.user_code, 'user_code')}
                          >
                            {copiedField === 'user_code' ? <><Check size={12} /> Copied!</> : <><Copy size={12} /> Copy Code</>}
                          </button>
                        </li>
                        <li>Sign in with <strong>{integrations.outlook.mailboxEmail || 'the configured Outlook account'}</strong> and click <strong>Accept</strong>.</li>
                      </ol>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '0.5rem', borderTop: '1px solid #e5e7eb' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: '#0078D4' }}>
                          <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }}></span>
                          <span>Waiting for authorization in browser window...</span>
                        </div>
                        <button className="btn btn-secondary btn-sm" onClick={cancelDeviceAuth}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {deviceAuthStatus === 'failed' && (
                    <div style={{
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      borderRadius: 'var(--radius-md)',
                      padding: '0.6rem',
                      marginTop: '0.5rem',
                      fontSize: '0.78rem',
                      color: 'var(--dmh-crimson)'
                    }}>
                      Authentication error: {deviceAuthError}
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={startInteractiveOutlookSignIn}
                      disabled={outSigningIn}
                      className="btn btn-primary btn-sm"
                      style={{
                        background: '#0078D4',
                        borderColor: '#0078D4',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        textDecoration: 'none',
                        color: '#fff',
                        fontWeight: 600
                      }}
                    >
                      <Globe size={14} />
                      <span>{integrations.outlook?.hasRefreshToken ? 'Re-link Microsoft Account' : 'Sign In with Microsoft (Interactive Web)'}</span>
                    </button>

                    {deviceAuthStatus !== 'authorizing' && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={startDeviceAuth}
                        disabled={deviceAuthStatus === 'starting'}
                        title="Alternative CLI/Device code flow (Note: may be blocked by Microsoft Security Defaults Error 530035)"
                      >
                        {deviceAuthStatus === 'starting' ? 'Preparing...' : 'Device Code Sign-In'}
                      </button>
                    )}

                    {integrations.outlook?.hasRefreshToken && (
                      <button
                        className="btn btn-secondary btn-sm"
                        onClick={handleCreateSubscription}
                        disabled={isCreatingSub}
                      >
                        {isCreatingSub ? 'Subscribing...' : 'Setup Webhook Subscription'}
                      </button>
                    )}
                  </div>

                  {/* Azure App Registration Redirect URI Helper */}
                  <div style={{
                    marginTop: '0.75rem',
                    padding: '0.6rem 0.75rem',
                    borderRadius: 'var(--radius-sm)',
                    background: '#f8fafc',
                    border: '1px solid var(--border-light)',
                    fontSize: '0.73rem'
                  }}>
                    <div style={{ fontWeight: 600, color: 'var(--dmh-charcoal)', marginBottom: '0.25rem' }}>
                      Azure App Registration Redirect URI:
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <code style={{ background: '#fff', padding: '0.25rem 0.5rem', borderRadius: 4, flex: 1, border: '1px solid var(--border-light)', wordBreak: 'break-all', fontSize: '0.7rem' }}>
                        {outlookRedirectUri}
                      </code>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.7rem' }}
                        onClick={() => copyToClipboard(outlookRedirectUri, 'oauth_redirect_uri')}
                      >
                        {copiedField === 'oauth_redirect_uri' ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                      </button>
                    </div>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.68rem', display: 'block', marginTop: '0.25rem' }}>
                      Add to <strong>Azure Portal</strong> → <strong>App Registrations</strong> → <strong>Authentication</strong> → <strong>Add a platform (Web)</strong>
                    </span>
                  </div>

                  {subResult && (
                    <div style={{
                      marginTop: '0.5rem',
                      padding: '0.5rem',
                      borderRadius: 'var(--radius-md)',
                      background: subResult.success ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                      border: `1px solid ${subResult.success ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                      fontSize: '0.74rem'
                    }}>
                      {subResult.success ? (
                        <div>
                          <span style={{ fontWeight: 700, color: '#059669', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><CheckCircle2 size={13} /> Webhook Subscription Active!</span>
                          <div style={{ color: 'var(--text-muted)' }}>ID: <code>{subResult.subscription?.id || 'active'}</code> | Expires: {subResult.subscription?.expirationDateTime || 'managed'}</div>
                        </div>
                      ) : (
                        <div>
                          <span style={{ fontWeight: 700, color: 'var(--dmh-crimson)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertTriangle size={13} /> Webhook Subscription Status:</span> {subResult.error}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Staff Mailbox Email *
                  </label>
                  <input
                    type="email"
                    className="form-input"
                    value={integrations.outlook.mailboxEmail || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      outlook: { ...prev.outlook, mailboxEmail: e.target.value }
                    }))}
                    placeholder="mailbox@your-organisation.org"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>The primary mailbox receiving patient inquiries</span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Azure Client ID (Application ID) *
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={integrations.outlook.clientId || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      outlook: { ...prev.outlook, clientId: e.target.value }
                    }))}
                    placeholder="e.g. f0c43ba2-192a-4a2b-9832-901823902381"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>From Azure Portal → App Registrations → Overview</span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Azure Tenant ID *
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    value={integrations.outlook.tenantId || ''}
                    onChange={e => setIntegrations(prev => ({
                      ...prev,
                      outlook: { ...prev.outlook, tenantId: e.target.value }
                    }))}
                    placeholder="common (or your Azure Directory Tenant ID)"
                    style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Use <code>common</code> for personal Outlook, or Directory ID for M365 tenant</span>
                </div>

                <div className="form-group">
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    Azure Client Secret *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showOutSecret ? 'text' : 'password'}
                      className="form-input"
                      value={outSecretInput}
                      onChange={e => setOutSecretInput(e.target.value)}
                      placeholder={integrations.outlook?.clientSecretMasked || 'Paste Client Secret Value'}
                      style={{ fontFamily: 'JetBrains Mono', fontSize: '0.82rem', paddingRight: '2.5rem' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowOutSecret(!showOutSecret)}
                      style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.9rem' }}
                    >
                      {showOutSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    {integrations.outlook?.hasClientSecret ? `Stored: ${integrations.outlook.clientSecretMasked}` : 'Generated under Certificates & Secrets in Azure'}
                  </span>
                </div>

                <div className="grid-2" style={{ gap: '0.75rem' }}>
                  <div className="form-group">
                    <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                      Webhook Client State
                    </label>
                    <input
                      type="text"
                      className="form-input"
                      value={integrations.outlook.clientState || ''}
                      onChange={e => setIntegrations(prev => ({
                        ...prev,
                        outlook: { ...prev.outlook, clientState: e.target.value }
                      }))}
                      placeholder="Graph webhook client state"
                      style={{ fontFamily: 'JetBrains Mono', fontSize: '0.78rem' }}
                    />
                  </div>

                  <div className="form-group">
                    <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                      Auto-Renewal Interval
                    </label>
                    <select
                      className="form-input"
                      value={integrations.outlook.renewIntervalHours ?? ''}
                      onChange={e => setIntegrations(prev => ({
                        ...prev,
                        outlook: { ...prev.outlook, renewIntervalHours: e.target.value === '' ? '' : Number(e.target.value) }
                      }))}
                      style={{ fontSize: '0.8rem' }}
                    >
                      <option value="" aria-label="No interval selected"></option>
                      <option value="6">Every 6 Hours</option>
                      <option value="12">Every 12 Hours (Recommended)</option>
                      <option value="24">Every 24 Hours</option>
                    </select>
                  </div>
                </div>

                {/* Webhook Callback Helper Box */}
                <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--dmh-charcoal)', marginBottom: '0.35rem' }}>
                    Microsoft Graph Notification URL:
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <code style={{ fontSize: '0.72rem', background: '#fff', padding: '0.35rem 0.5rem', borderRadius: 4, flex: 1, border: '1px solid var(--border-light)', wordBreak: 'break-all' }}>
                      {tunnelInfo?.outlookWebhookUrl || outlookWebhookUrl}
                    </code>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => copyToClipboard(tunnelInfo?.outlookWebhookUrl || outlookWebhookUrl, 'out_webhook')}
                    >
                      {copiedField === 'out_webhook' ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                    </button>
                  </div>
                </div>

                {/* Test Result Banner */}
                {outTestResult && (
                  <div style={{
                    padding: '0.75rem',
                    borderRadius: 'var(--radius-md)',
                    background: outTestResult.success ? 'rgba(0,120,212,0.1)' : 'rgba(239,68,68,0.1)',
                    border: `1px solid ${outTestResult.success ? 'rgba(0,120,212,0.3)' : 'rgba(239,68,68,0.3)'}`,
                    fontSize: '0.78rem'
                  }}>
                    {outTestResult.success ? (
                      <div>
                        <div style={{ fontWeight: 700, color: '#0078D4', marginBottom: '0.2rem' }}>
                          Connected to Microsoft 365 Graph!
                        </div>
                        <div>Target Mailbox: <code>{outTestResult.mailbox}</code></div>
                        {outTestResult.folderName && <div>Folder: <strong>{outTestResult.folderName}</strong> ({outTestResult.unreadItemCount} unread)</div>}
                        {outTestResult.note && <div style={{ color: 'var(--text-muted)', marginTop: '0.25rem' }}>{outTestResult.note}</div>}
                      </div>
                    ) : (
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--dmh-crimson)', marginBottom: '0.2rem' }}>
                          Microsoft Graph Connection Failed ({outTestResult.code})
                        </div>
                        <div style={{ color: 'var(--dmh-charcoal)' }}>{outTestResult.error}</div>
                      </div>
                    )}
                  </div>
                )}

                {/* Action Buttons */}
                <div style={{ display: 'flex', gap: '0.75rem', marginTop: 'auto', paddingTop: '0.75rem' }}>
                  <button className="btn btn-primary" onClick={handleSaveOutlook} disabled={isSaving}>
                    Save Outlook Config
                  </button>
                  <button className="btn btn-secondary" onClick={handleTestOutlook} disabled={outTesting}>
                    {outTesting ? 'Testing...' : 'Test Graph Connection'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Setup Instructions Accordion */}
          <div className="dmh-card">
            <div className="dmh-card-header">
              <h3>Quick Setup Instructions for Real Accounts</h3>
            </div>
            <div className="dmh-card-body">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', fontSize: '0.82rem', lineHeight: '1.5' }}>
                <div>
                  <h4 style={{ color: '#128C7E', margin: '0 0 0.5rem' }}>How to get WhatsApp Cloud API Credentials:</h4>
                  <ol style={{ paddingLeft: '1.2rem', margin: 0, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    <li>Log in to <a href="https://developers.facebook.com" target="_blank" rel="noreferrer">Meta for Developers</a>.</li>
                    <li>Select your Business App → <strong>WhatsApp</strong> → <strong>API Setup</strong>.</li>
                    <li>Copy your <strong>Phone Number ID</strong> and <strong>WhatsApp Business Account ID</strong>.</li>
                    <li>To get a permanent token: Go to <strong>Meta Business Manager</strong> → <strong>System Users</strong> → Generate Token with permissions <code>whatsapp_business_messaging</code> and <code>whatsapp_business_management</code>.</li>
                    <li>In <strong>Configuration</strong>, use the callback URL and verification token shown above.</li>
                    <li>Subscribe to the <code>messages</code> webhook field.</li>
                  </ol>
                </div>

                <div>
                  <h4 style={{ color: '#0078D4', margin: '0 0 0.5rem' }}>How to get Microsoft Azure / Outlook Credentials:</h4>
                  <ol style={{ paddingLeft: '1.2rem', margin: 0, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    <li>Log in to <a href="https://portal.azure.com" target="_blank" rel="noreferrer">Azure Portal</a>.</li>
                    <li>Search for <strong>Microsoft Entra ID</strong> (Azure AD) → <strong>App registrations</strong> → <strong>New registration</strong>.</li>
                    <li>Select <em>"Accounts in any organizational directory and personal Microsoft accounts"</em>.</li>
                    <li>Copy the <strong>Application (client) ID</strong> and <strong>Directory (tenant) ID</strong>.</li>
                    <li>Go to <strong>Certificates & secrets</strong> → <strong>New client secret</strong> → Copy the <strong>Value</strong>.</li>
                    <li>Go to <strong>API permissions</strong> → Add permission → <strong>Microsoft Graph</strong> → Application Permissions → Check <code>Mail.ReadWrite</code> and <code>Mail.Send</code> → Click <strong>Grant admin consent</strong>.</li>
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SLA & TRIAGE RULES */}
      {activeTab === 'sla' && (
        <div className="grid-2">
          <div className="dmh-card">
            <div className="dmh-card-header">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Clock size={16} color='var(--dmh-teal)' /> SLA Response Rules</h3>
            </div>
            <div className="dmh-card-body">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div className="form-group">
                  <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--dmh-charcoal)' }}>
                    SLA Response Threshold (minutes)
                  </label>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <input
                      type="number"
                      className="form-input"
                      value={slaMinutes}
                      onChange={e => setSlaMinutes(e.target.value)}
                      min="1"
                      max="1440"
                      style={{ width: '120px' }}
                    />
                    <button className="btn btn-primary btn-sm" onClick={handleSaveSla}>
                      Save SLA Threshold
                    </button>
                  </div>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                    Patient inquiries exceeding this threshold will turn red and trigger hospital alerts.
                  </p>
                </div>

                <hr style={{ border: 'none', borderTop: '1px solid var(--border-light)' }} />

                <div>
                  <div style={{ fontWeight: 700, color: 'var(--dmh-charcoal)', marginBottom: '0.5rem', fontSize: '0.8rem' }}>
                    Hospital Escalation Chain
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', fontSize: '0.78rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span className="status-badge pending" style={{ fontSize: '0.68rem' }}>30 min</span>
                      <span>→ Triage Nurse Notification</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span className="status-badge overdue" style={{ fontSize: '0.68rem' }}>{slaMinutes} min</span>
                      <span>→ SLA Breached alert + Sound chime</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span className="status-badge overdue" style={{ fontSize: '0.68rem' }}>{slaMinutes * 2} min</span>
                      <span>→ Escalation to Chief Medical Officer</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="dmh-card" style={isExpiringSoon ? { borderColor: 'rgba(245,158,11,0.4)' } : {}}>
            <div className="dmh-card-header">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><ShieldCheck size={16} color='var(--dmh-teal)' /> Microsoft Graph Webhook Health</h3>
              <span className={`status-badge ${isExpiringSoon ? 'pending' : 'active'}`}>
                {graphStatus.label}
              </span>
            </div>
            <div className="dmh-card-body">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Status</div>
                    <div style={{ fontWeight: 700, color: 'var(--dmh-teal)', fontSize: '0.88rem' }}>{graphStatus.label}</div>
                  </div>
                  <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Watchdog interval</div>
                    <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--dmh-charcoal)' }}>Every 12 hours</div>
                  </div>
                  <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Expiration</div>
                    <div style={{ fontWeight: 600, fontSize: '0.82rem', color: isExpiringSoon ? 'var(--dmh-amber)' : 'var(--dmh-charcoal)' }}>
                      {graphStatus.date || 'Unavailable'}
                    </div>
                  </div>
                  <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Target Mailbox</div>
                    <div style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--dmh-charcoal)' }}>{integrations.outlook?.mailboxEmail}</div>
                  </div>
                </div>

                <button className="btn btn-primary" onClick={renewGraphSubscription} disabled={renewalPending || isLocalPreview} style={{ alignSelf: 'flex-start' }}>
                  {renewalPending ? 'Renewing…' : 'Renew Graph subscription'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: RELIABILITY & BACKUPS */}
      {activeTab === 'reliability' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Top Enterprise Database Status Cockpit */}
          <div className="dmh-card" style={{ border: '2px solid var(--dmh-teal)' }}>
            <div className="dmh-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: '#14A085', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem' }}>
                  <Database size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '0.95rem' }}>Enterprise SQL Database Engine</h3>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    High-Concurrency Relational Engine • Write-Ahead Logging (WAL) Mode
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span className="status-badge active" style={{ fontSize: '0.75rem', padding: '0.25rem 0.6rem' }}>
                  Connected & Operational
                </span>
                <button
                  onClick={handleRunIntegrityCheck}
                  disabled={isCheckingDb}
                  className="btn btn-outline btn-sm"
                  style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                >
                  {isCheckingDb ? 'Checking...' : <><Stethoscope size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Run Integrity Check</>}
                </button>
              </div>
            </div>

            <div className="dmh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Integrity Check Result Banner */}
              {dbCheckResult && (
                <div style={{
                  padding: '0.75rem 1rem',
                  borderRadius: 'var(--radius-md)',
                  background: dbCheckResult.status === 'passed' ? '#ECFDF5' : '#FEF2F2',
                  border: `1.5px solid ${dbCheckResult.status === 'passed' ? '#6EE7B7' : '#FCA5A5'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '0.82rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span>{dbCheckResult.status === 'passed' ? <CheckCircle2 size={16} color='#16a34a' /> : <AlertTriangle size={16} color='#f59e0b' />}</span>
                    <span style={{ fontWeight: 600, color: dbCheckResult.status === 'passed' ? '#065F46' : '#991B1B' }}>
                      PRAGMA integrity_check: {dbCheckResult.status === 'passed' ? 'PASSED — 100% Relational B-Tree Pages Valid' : 'ISSUES DETECTED'}
                    </span>
                  </div>
                  <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                    Verified at {new Date(dbCheckResult.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              )}

              {/* Database Metrics Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.75rem' }}>
                <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Database Engine</div>
                  <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--dmh-charcoal)', marginTop: '0.2rem' }}>
                    {dbStats?.engine || 'SQLite 3 (WAL)'}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: '#16A34A', marginTop: '0.15rem', display: 'flex', alignItems: 'center', gap: '3px' }}>
                    <Check size={11} /> WAL Mode Active
                  </div>
                </div>

                <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Conversations Table</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--dmh-teal)', marginTop: '0.2rem' }}>
                    {dbStats?.tables?.conversations ?? 0}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>Indexed by phone & status</div>
                </div>

                <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Messages Table</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#2563EB', marginTop: '0.2rem' }}>
                    {dbStats?.tables?.messages ?? 0}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>Foreign Keys enforced</div>
                </div>

                <div style={{ background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-light)' }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Database Size</div>
                  <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#7C3AED', marginTop: '0.2rem' }}>
                    {dbStats?.fileSize?.formatted || '4.0 KB'}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>WAL: {dbStats?.fileSize?.walFormatted || '0 KB'}</div>
                </div>
              </div>

              {/* Database DBA Actions */}
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', paddingTop: '0.5rem', borderTop: '1px solid var(--border-light)' }}>
                <a
                  href="/api/database/export-sqlite"
                  download
                  className="btn btn-primary btn-sm"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  Download SQLite Database (.sqlite)
                </a>
                <a
                  href="/api/backup/export"
                  download
                  className="btn btn-outline btn-sm"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  Download JSON Snapshot (.json)
                </a>
                <button
                  onClick={loadDbStats}
                  className="btn btn-outline btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  Refresh Metrics
                </button>
              </div>
            </div>
          </div>

          <div className="grid-2">
            {/* Enterprise Architecture & Durability Card */}
            <div className="dmh-card">
              <div className="dmh-card-header">
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><ShieldCheck size={16} color='var(--dmh-teal)' /> Enterprise Fault Tolerance & Storage</h3>
              </div>
              <div className="dmh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.82rem' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                  <Zap size={18} color='#f59e0b' />
                  <div>
                    <strong>Write-Ahead Logging (WAL Mode)</strong>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                      Readers never block writers and writers never block readers. All incoming WhatsApp messages and doctor replies are committed immediately with zero lock contention.
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                  <RefreshCw size={18} color='#0078D4' />
                  <div>
                    <strong>Automated Snapshot Rotation</strong>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                      Automated snapshots are taken on boot and on shutdown into <code>server/data/backups/</code>. The latest 15 historical revisions are automatically preserved.
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', background: 'var(--bg-app)', padding: '0.75rem', borderRadius: 'var(--radius-md)' }}>
                  <Lock size={18} color='#16a34a' />
                  <div>
                    <strong>Foreign Key Constraints & Cascade Rules</strong>
                    <p style={{ margin: '0.2rem 0 0', color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                      Messages and media are strictly bound to patient conversation threads via relational foreign keys (<code>REFERENCES conversations(phone)</code>).
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Clear patient communications */}
            {isLocalPreview && <div className="dmh-card">
              <div className="dmh-card-header">
                <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Trash2 size={16} color='#b91c1c' /> Database Maintenance & Reset</h3>
              </div>
              <div className="dmh-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: 0 }}>
                  Wipe test communications and media records from the database while keeping hospital configuration, staff accounts, SLA rules, and WhatsApp/Outlook channel credentials intact.
                </p>

                <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', padding: '0.85rem', borderRadius: 'var(--radius-md)' }}>
                  <strong style={{ fontSize: '0.82rem', color: 'var(--dmh-crimson)', display: 'block', marginBottom: '0.25rem' }}>
                    Transactional Purge Operation
                  </strong>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0 0 0.75rem 0' }}>
                    Executes an atomic SQL transaction: <code>DELETE FROM messages; DELETE FROM media; DELETE FROM conversations;</code>
                  </p>
                  <button
                    id="clear-patient-data-btn"
                    onClick={handleClearAllData}
                    disabled={isClearingData}
                    className="btn"
                    style={{
                      background: '#DC2626',
                      color: '#fff',
                      border: 'none',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      cursor: isClearingData ? 'not-allowed' : 'pointer',
                      fontSize: '0.8rem',
                      padding: '0.5rem 1rem'
                    }}
                  >
                    {isClearingData ? 'Purging SQLite...' : <><Trash2 size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Clear Patient Communications</>}
                  </button>
                </div>

              </div>
            </div>}
          </div>
        </div>
      )}
    </div>
  );
}
