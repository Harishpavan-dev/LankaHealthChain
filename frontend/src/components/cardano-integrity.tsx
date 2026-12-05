'use client';

import { useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';

export type CardanoVerification = {
  cardanoStatus: string;
  onchainVerified: boolean;
  explorerUrl?: string | null;
  reason?: string;
};

export function CardanoIntegrity({ revisionId, anchorStatus }: { revisionId: string; anchorStatus: string }) {
  const [result, setResult] = useState<CardanoVerification>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = result?.cardanoStatus ?? anchorStatus;

  async function check() {
    setBusy(true);
    setError('');
    setResult(undefined);
    try { setResult(await api<CardanoVerification>(`/records/${revisionId}/verification`)); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not verify the record'); }
    finally { setBusy(false); }
  }

  return <div className="field">
    <div className="actions">
      <span className="pill" aria-live="polite" data-tone={result?.onchainVerified ? 'success' : status.includes('FAILED') ? 'error' : undefined}>
        Cardano {result?.onchainVerified ? 'Verified' : status === 'VERIFICATION_FAILED' ? 'Failed' : statusLabel(status)}
      </span>
      <button type="button" className="btn secondary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Verify integrity'}</button>
      {result?.explorerUrl && <a className="btn secondary" href={result.explorerUrl} target="_blank" rel="noreferrer">View Preprod transaction ↗</a>}
    </div>
    {result?.reason && <p className="muted">{status === 'FAILED' ? statusLabel(result.reason) : result.reason}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </div>;
}
