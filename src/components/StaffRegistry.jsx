import React, { useEffect, useState } from 'react';
import { Search, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AccountDialog } from './AccountDialog';

const blank = { name: '', email: '', employeeId: '', role: 'staff' };

function TemporaryPasswordDialog({ credentials, onClose }) {
  const [copyStatus, setCopyStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(credentials.temporaryPassword);
      setCopyStatus('Copied.');
    } catch {
      setCopyStatus('Select the password and copy it manually.');
    }
  }

  return (
    <AccountDialog title="Temporary password" onClose={onClose}>
      <form method="dialog" className="account-form">
        <p>Share this password privately with {credentials.name}. They sign in using DMH Employee ID <strong>{credentials.employeeId}</strong>. The password is shown once. It expires when the employee sets a password or at {new Date(credentials.expiresAt).toLocaleString()}.</p>
        <label>Temporary password
          <input className="form-input" value={credentials.temporaryPassword} autoComplete="off" readOnly onFocus={event => event.target.select()} />
        </label>
        {copyStatus && <p role="status">{copyStatus}</p>}
        <div className="account-actions">
          <button type="button" className="btn btn-primary" onClick={copy}>Copy password</button>
          <button className="btn btn-secondary">Done</button>
        </div>
      </form>
    </AccountDialog>
  );
}

export function StaffRegistry() {
  const { isAdmin } = useAuth();
  const [accounts, setAccounts] = useState(null);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [credentials, setCredentials] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/users', { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load the Staff Registry.');
        setAccounts((await response.json()).users);
      })
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, []);

  const change = event => {
    const { name, value } = event.target;
    setDraft(previous => ({ ...previous, [name]: value }));
  };

  const create = async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/auth/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not create the login.');
      setAccounts(previous => [...(previous || []), result.user]);
      setDraft(blank);
      setNotice('Login created.');
      setCredentials({ temporaryPassword: result.temporaryPassword, expiresAt: result.expiresAt, name: result.user.name, employeeId: result.user.employeeId });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async account => {
    if (!window.confirm(`Reset the password for ${account.name} and sign out their existing sessions?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/auth/users/${account.id}/reset-password`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not reset the password.');
      setNotice('Password reset.');
      setCredentials({ temporaryPassword: result.temporaryPassword, expiresAt: result.expiresAt, name: account.name, employeeId: account.employeeId });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async account => {
    if (!window.confirm(`Remove the login for ${account.name}?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/auth/users/${account.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not remove the login.');
      setAccounts(previous => previous.filter(item => item.id !== account.id));
      setNotice('Login removed.');
    } catch (problem) {
      setError(problem.message);
    } finally {
      setBusy(false);
    }
  };

  const query = search.trim().toLowerCase();
  const visibleAccounts = query ? accounts?.filter(account =>
    [account.name, account.employeeId, account.email].some(value => String(value ?? '').toLowerCase().includes(query))
  ) : accounts;

  return (
    <section className="dmh-card">
      <div className="dmh-card-header">
        <h3><Users size={16} aria-hidden="true" /> Hospital Staff Registry</h3>
      </div>
      <div className="dmh-card-body">
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <form onSubmit={create} className="staff-login-form">
          <label>Employee name
            <input className="form-input" name="name" value={draft.name} onChange={change} maxLength={128} required />
          </label>
          <label>DMH employee ID
            <input className="form-input" name="employeeId" value={draft.employeeId} onChange={change} maxLength={64} required />
          </label>
          <label>Work email
            <input className="form-input" name="email" type="email" value={draft.email} onChange={change} required />
          </label>
          {isAdmin && (
            <label>Role
              <select className="form-input" name="role" value={draft.role} onChange={change}>
                <option value="staff">Staff</option>
                <option value="mediclaim_admin">Mediclaim Administrator</option>
              </select>
            </label>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>Create login</button>
        </form>
        <div className="search-box" style={{ marginBottom: '0.75rem' }}>
          <span className="search-icon" aria-hidden="true"><Search size={14} /></span>
          <input
            type="search"
            aria-label="Search staff"
            placeholder="Search by name, DMH employee ID, or work email"
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
        </div>
        {visibleAccounts?.length > 0 ? (
          <div className="table-wrapper">
            <table className="dmh-table">
              <thead><tr><th>Employee</th><th>DMH ID</th><th>Work email</th><th>Role</th><th>Actions</th></tr></thead>
              <tbody>
                {visibleAccounts.map(account => (
                  <tr key={account.id}>
                    <td>{account.name}</td><td>{account.employeeId}</td><td>{account.email}</td><td>{account.roleLabel}</td>
                    <td>{account.role !== 'admin' && <div className="account-actions">
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                        aria-label={`Reset Password for ${account.name}`} onClick={() => reset(account)}>Reset Password</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                        aria-label={`Remove login for ${account.name}`} onClick={() => remove(account)}>Remove</button>
                    </div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : accounts && <p>{accounts.length ? 'No employees match your search.' : 'No employee logins yet.'}</p>}
      </div>
      {credentials && <TemporaryPasswordDialog credentials={credentials} onClose={() => setCredentials(null)} />}
    </section>
  );
}
