'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { TextField } from '@/components/onboarding-fields';
import { AccessLayout } from '@/components/workspace-frame';
import { openApi } from '@/lib/auth';

export default function AccountSetup() {
  const [token, setToken] = useState<string | null>(null);
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    setToken(current => current || fragment);
    if (fragment) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = values.get('password');
    if (password !== values.get('confirm')) { setError('Passwords must match.'); return; }
    setBusy(true);
    setError('');
    try {
      const account = await openApi<{ role: string }>('/account-setup', { method: 'POST', body: JSON.stringify({ token, password }) });
      form.reset();
      setToken('');
      setRole(account.role);
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  const workspace = { doctor: '/doctor', hospital_admin: '/hospital-admin', patient: '/patient' }[role] ?? '/';
  return <AccessLayout title="Set up your account" contextTitle="Account activation"
    description="Your invitation connects your account to the role assigned by your hospital or network administrator.">
      {error && <p className="notice error" role="alert">{error}</p>}
      {role ? <><p className="muted" role="status">Your password is set. You can now sign in with your invited email address.</p>
        <Link className="btn" href={workspace}>Continue to sign in</Link></>
        : token === null ? <p className="muted" role="status">Loading account setup…</p>
        : !/^[A-Za-z0-9_-]{43}$/.test(token) ? <p className="muted">Open the full one-time link supplied by your hospital or network administrator.</p>
        : <form onSubmit={activate}>
          <p className="muted">Use at least 12 characters and three of these character types: lowercase letters, uppercase letters, numbers, and symbols.</p>
          <TextField label="New password" name="password" autoComplete="new-password" type="password" required minLength={12} maxLength={128} />
          <TextField label="Confirm password" name="confirm" autoComplete="new-password" type="password" required minLength={12} maxLength={128} />
          <button className="btn" disabled={busy}>{busy ? 'Setting password…' : 'Set password'}</button>
        </form>}
  </AccessLayout>;
}
