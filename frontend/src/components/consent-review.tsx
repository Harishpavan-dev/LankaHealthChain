'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Gate } from './portal';
import { AccessLayout } from './workspace-frame';
import { api } from '@/lib/auth';
import { signedDecision } from '@/lib/consent-device';
import { resourceLabel, statusLabel } from '@/lib/display-labels';

const storageKey = 'lhc-consent-review-token';
type ReviewDetails = {
  id: string; doctorName: string; hospitalName: string; sourceHospitalName?: string; purpose: string;
  requestedTypes: string[]; requestedDurationMinutes: number; decisionDeadlineAt: string; emailLinkExpiresAt: string;
};

export function ConsentReview() {
  const [token, setToken] = useState<string | null | undefined>();
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (/^[a-zA-Z0-9_-]{43}$/.test(fragment)) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      window.sessionStorage.setItem(storageKey, fragment);
    }
    setToken(window.sessionStorage.getItem(storageKey));
  }, []);
  if (token === undefined) return <AccessLayout title="Review record access"><p role="status">Opening your request…</p></AccessLayout>;
  return <Gate role="Patient"><Review token={token} /></Gate>;
}

function Review({ token }: { token: string | null }) {
  const [request, setRequest] = useState<ReviewDetails>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState('');
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    api<ReviewDetails>('/consent-links/review', {
      method: 'POST', body: JSON.stringify({ token }), signal: controller.signal,
    }).then(setRequest).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [token]);

  async function decide(approve: boolean, id: string) {
    setBusy(true);
    setError('');
    try {
      const signature = approve ? await signedDecision(id, 'grant') : {};
      await api(`/access-requests/${id}/${approve ? 'approve' : 'reject'}`, {
        method: 'POST', body: JSON.stringify({ token, ...signature }),
      });
      window.sessionStorage.removeItem(storageKey);
      setOutcome(approve ? 'Approval signed. Access will begin after Midnight confirmation.' : 'Request rejected. Access is denied.');
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not submit the decision'); }
    finally { setBusy(false); }
  }

  return <AccessLayout title="Review record access" contextTitle="Patient consent"
    description="Review who is requesting access, what they need, and how long they need it.">
    {error && <p className="notice error" role="alert">{error}</p>}
    {!request && !error && <p role="status">{token ? 'Checking your approval link…' : 'Open the approval link from your email.'}</p>}
    {request && !outcome && <>
      <dl className="field">
        <div><dt>Requesting doctor</dt><dd>{request.doctorName}</dd></div>
        <div><dt>Receiving hospital</dt><dd>{request.hospitalName}</dd></div>
        <div><dt>Source hospital</dt><dd>{request.sourceHospitalName}</dd></div>
        <div><dt>Purpose</dt><dd>{statusLabel(request.purpose)}</dd></div>
        <div><dt>Record categories</dt><dd>{request.requestedTypes.map(resourceLabel).join(', ')}</dd></div>
        <div><dt>Access duration</dt><dd>{request.requestedDurationMinutes} minutes from signing</dd></div>
        <div><dt>Access would expire at approximately</dt><dd>{new Date(Date.now() + request.requestedDurationMinutes * 60_000).toLocaleString()}</dd></div>
        <div><dt>Review link expires</dt><dd>{new Date(request.emailLinkExpiresAt).toLocaleString()}</dd></div>
      </dl>
      <p className="muted">Approving enrolls this browser if it is your first decision. Use this browser to revoke access later.</p>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => decide(true, request.id)}>Approve</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={() => decide(false, request.id)}>Reject</button>
      </div>
    </>}
    {outcome && <p className="notice" role="status">{outcome}</p>}
    <Link href="/patient" className="auth-back">Open patient dashboard</Link>
  </AccessLayout>;
}
