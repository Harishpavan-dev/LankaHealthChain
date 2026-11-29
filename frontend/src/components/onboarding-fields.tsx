'use client';

import { useState, type ComponentProps } from 'react';

export type Invitation = { setupUrl: string; expiresAt: string };

export function TextField({ label, ...props }: ComponentProps<'input'> & { label: string }) {
  return <label className="field">{label}<input className="input" {...props} /></label>;
}

export function formValues(form: HTMLFormElement) {
  return Object.fromEntries([...new FormData(form)].flatMap(([key, value]) => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed ? [[key, trimmed]] : [];
  }));
}

export function SetupInvitation({ invitation }: { invitation: Invitation }) {
  const [copied, setCopied] = useState(false);
  return <div className="card">
    <strong>One-time setup link</strong>
    <p className="muted">Share privately with the verified recipient. Expires {new Date(invitation.expiresAt).toLocaleString()}.</p>
    <TextField label="Setup link" readOnly value={invitation.setupUrl} onFocus={event => event.target.select()} />
    <button className="btn secondary" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(invitation.setupUrl); setCopied(true); } catch { setCopied(false); }
    }}>Copy setup link</button>
    {copied && <span role="status"> Link copied.</span>}
  </div>;
}
