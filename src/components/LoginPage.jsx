import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  Smartphone,
  AlertCircle,
  Eye,
  EyeOff,
  ShieldCheck,
  BriefcaseBusiness,
  Users
} from 'lucide-react';

const loginRoles = {
  admin: { label: 'Super Administrator', icon: ShieldCheck },
  mediclaim_admin: { label: 'Mediclaim Administrator', icon: BriefcaseBusiness },
  staff: { label: 'Staff', icon: Users }
};

const blank = { identifier: '', password: '' };

export function LoginPage() {
  const { login } = useAuth();
  const [credentials, setCredentials] = useState(blank);
  const { identifier, password } = credentials;
  const [previewAccounts, setPreviewAccounts] = useState([]);
  const passwordInput = useRef(null);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordSetup, setPasswordSetup] = useState(null);

  useEffect(() => {
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
    if (!isLocal) return;

    const controller = new AbortController();
    (async () => {
      try {
        const options = { signal: controller.signal, cache: 'no-store' };
        let response = await fetch('/api/auth/preview-accounts', options);
        if (response.status === 404) {
          response = await fetch('/api/auth/preview-accounts', { ...options, method: 'POST' });
        }
        if (!response.ok) return;
        const accounts = (await response.json()).filter(({ role, employeeId }) => employeeId && Object.hasOwn(loginRoles, role));
        if (!accounts.length || controller.signal.aborted) return;
        setPreviewAccounts(accounts);

      } catch {
        // Manual sign-in remains available.
      }
    })();
    return () => controller.abort();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);

    const form = new FormData(e.currentTarget);
    const input = { identifier: form.get('username'), password: form.get('password') };
    const result = await login(input);
    setIsSubmitting(false);
    if (!result.success) {
      setError(result.error);
    } else if (result.passwordSetupRequired) {
      setPasswordSetup(input);
      setCredentials(previous => ({ ...previous, password: '' }));
    }
  };

  const setPersonalPassword = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = form.get('newPassword');
    if (newPassword !== form.get('confirmPassword')) {
      setError('The new passwords do not match.');
      return;
    }
    setError('');
    setIsSubmitting(true);
    const result = await login({ ...passwordSetup, newPassword });
    setIsSubmitting(false);
    if (!result.success) {
      setError(result.error);
      if (['TEMPORARY_PASSWORD_EXPIRED', 'PASSWORD_SETUP_RESTART'].includes(result.code)) setPasswordSetup(null);
    }
  };

  function fillPreviewAccount(account) {
    setCredentials({ identifier: account.employeeId, password: account.password });
    setError('');
    setShowPassword(false);
    passwordInput.current?.focus();
  }

  return (
    <div className="login-page">
      <div className="login-card">
        {/* Logo & Hospital Name */}
        <div className="login-logo">
          <img src="/logo-dmh.png" alt="DMH Logo" />
          <h1>
            Deenanath Mangeshkar Hospital
            <span>& Research Center, Pune</span>
          </h1>
          <div className="login-badge">
            <Smartphone size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 4 }} /> Patient Communication Command Center
          </div>
        </div>

        {passwordSetup ? (
          <form className="login-form" onSubmit={setPersonalPassword}>
            <h2>Set your password</h2>
            <p>Choose a password to finish signing in. Use 8 to 128 characters.</p>
            {error && <div className="login-error" role="alert">{error}</div>}
            <div className="form-group">
              <label htmlFor="setup-new-password">New password</label>
              <input id="setup-new-password" name="newPassword" className="form-input" type="password"
                autoComplete="new-password" minLength={8} maxLength={128} required autoFocus />
            </div>
            <div className="form-group">
              <label htmlFor="setup-confirm-password">Confirm new password</label>
              <input id="setup-confirm-password" name="confirmPassword" className="form-input" type="password"
                autoComplete="new-password" minLength={8} maxLength={128} required />
            </div>
            <button type="submit" className="login-btn" disabled={isSubmitting}>Set password and sign in</button>
            <button type="button" className="btn btn-secondary" disabled={isSubmitting} onClick={() => {
              setPasswordSetup(null);
              setError('');
            }}>Back to sign in</button>
          </form>
        ) : (
        <form className="login-form" onSubmit={handleSubmit}>
          {error && (
            <div className="login-error" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <AlertCircle size={16} color="#ef4444" />
              <span>{error}</span>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="login-identifier">DMH Employee ID</label>
            <input
              id="login-identifier"
              name="username"
              type="text"
              className="form-input"
              autoCapitalize="none"
              spellCheck={false}
              value={identifier}
              onChange={(e) => setCredentials({ ...credentials, identifier: e.target.value })}
              required
              autoComplete="username"
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="login-password">Password</label>
            <div style={{ position: 'relative' }}>
              <input
                id="login-password"
                name="password"
                ref={passwordInput}
                type={showPassword ? 'text' : 'password'}
                className="form-input"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setCredentials({ ...credentials, password: e.target.value })}
                required
                autoComplete="current-password"
                style={{ width: '100%', paddingRight: '3rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '0.75rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  padding: '0.25rem',
                  display: 'flex',
                  alignItems: 'center'
                }}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="login-btn"
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ 
                  width: '16px', 
                  height: '16px', 
                  border: '2px solid rgba(255,255,255,0.3)', 
                  borderTopColor: 'white', 
                  borderRadius: '50%', 
                  display: 'inline-block',
                  animation: 'spin 0.8s linear infinite'
                }} />
                Authenticating...
              </span>
            ) : (
              'Sign In'
            )}
          </button>
        </form>
        )}

        {!passwordSetup && previewAccounts.length > 0 && <div role="group" aria-label="Demo accounts" style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-light)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', textAlign: 'center' }}>
            Demo accounts
          </div>
          {previewAccounts.map(account => {
            const { role } = account;
            const { icon: Icon, label } = loginRoles[role];
            const selected = identifier === account.employeeId;
            return (
              <button
                key={role}
                type="button"
                id={`quick-fill-${role}`}
                className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={selected}
                disabled={isSubmitting}
                onClick={() => fillPreviewAccount(account)}
                style={{ justifyContent: 'center' }}
              >
                <Icon size={16} /> {label}
              </button>
            );
          })}
        </div>}

        {/* Accreditation Footer */}
        <div className="login-footer">
          <div className="login-accreditation">
            <span className="badge-dot" style={{ background: '#D32F2F' }}></span>
            <span>NABH Accredited</span>
          </div>
          <span style={{ color: 'var(--border-light)' }}>•</span>
          <div className="login-accreditation">
            <span className="badge-dot" style={{ background: '#14A085' }}></span>
            <span>NABL Accredited</span>
          </div>
          <span style={{ color: 'var(--border-light)' }}>•</span>
          <div className="login-accreditation">
            <span className="badge-dot" style={{ background: '#6366F1' }}></span>
            <span>ISO 9001:2015</span>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
