import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { AccountDialog } from './AccountDialog';

export function ChangePasswordDialog({ onClose }) {
  const { changePassword } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = form.get('newPassword');
    if (newPassword !== form.get('confirmPassword')) {
      setError('The new passwords do not match.');
      return;
    }
    setError('');
    setBusy(true);
    const result = await changePassword(form.get('currentPassword'), newPassword);
    setBusy(false);
    if (result.success) setChanged(true);
    else setError(result.error);
  }

  return (
    <AccountDialog title="Change Password" onClose={onClose}>
      {changed ? (
        <form method="dialog" className="account-form">
          <p role="status">Password changed. Your other sessions were signed out.</p>
          <button className="btn btn-primary" autoFocus>Done</button>
        </form>
      ) : (
        <form className="account-form" onSubmit={submit}>
          {error && <div className="login-error" role="alert">{error}</div>}
          <label>Current password
            <input className="form-input" name="currentPassword" type="password" autoComplete="current-password" required autoFocus />
          </label>
          <label>New password
            <input className="form-input" name="newPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
          </label>
          <label>Confirm new password
            <input className="form-input" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
          </label>
          <p>Use 8 to 128 characters.</p>
          <div className="account-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>Save password</button>
            <button type="button" className="btn btn-secondary"
              onClick={event => event.currentTarget.closest('dialog').close()} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}
    </AccountDialog>
  );
}
