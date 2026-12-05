'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';

type Batch = {
  id: string; root: string; recordCount: number; status: 'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED';
  txHash: string | null; explorerUrl: string | null; errorCode: string | null; submittedAt: string | null; confirmedAt: string | null;
};
type BatchPage = { items: Batch[]; nextCursor: string | null; providerConfigured: boolean; canSubmit: boolean };
type LaceWallet = {
  getNetworkId(): Promise<number>;
  getUtxos(): Promise<string[] | null>;
  signTx(tx: string, partialSign: boolean): Promise<string>;
};

function laceExtension() {
  return (window as Window & { cardano?: { lace?: { enable(): Promise<LaceWallet> } } }).cardano?.lace;
}

const batchesPath = '/admin/cardano/batches';

export function CardanoBatches() {
  const [page, setPage] = useState<BatchPage>();
  const [busy, setBusy] = useState<string | null>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<BatchPage>(batchesPath, { signal: controller.signal }).then(setPage).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load Cardano batches');
    }).finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, []);

  async function run(action: string, work: () => Promise<void>) {
    setBusy(action);
    setError('');
    setNotice('');
    try { await work(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Lace could not complete the operation. Check the wallet and try again.'); }
    finally { setBusy(null); }
  }

  async function load(cursor?: string | null) {
    const result = await api<BatchPage>(cursor ? `${batchesPath}?cursor=${cursor}` : batchesPath);
    setPage(previous => cursor && previous ? { ...result, items: [...previous.items, ...result.items] } : result);
  }

  async function sign(batch: Batch) {
    const lace = laceExtension();
    if (!lace) throw new Error('Open this page in a browser with the Lace extension installed.');
    const wallet = await lace.enable();
    if (await wallet.getNetworkId() !== 0) throw new Error('Switch Lace to Cardano Preprod before signing.');
    const utxos = (await wallet.getUtxos())?.filter(cbor => cbor.length <= 4096).slice(0, 40);
    if (!utxos?.length) throw new Error('Fund your Lace Preprod wallet with test ADA and wait for the deposit to appear.');
    const path = `${batchesPath}/${batch.root}`;
    const { unsignedTx } = await api<{ unsignedTx: string }>(`${path}/prepare`, {
      method: 'POST', body: JSON.stringify({ utxos }),
    });
    if (await wallet.getNetworkId() !== 0) throw new Error('Lace network changed. Switch back to Preprod and retry.');
    const witness = await wallet.signTx(unsignedTx, true);
    const submitted = await api<Batch>(`${path}/submit`, { method: 'POST', body: JSON.stringify({ witness }) });
    setPage(previous => previous && { ...previous, items: previous.items.map(item => item.id === submitted.id ? submitted : item) });
    setNotice(submitted.status === 'CONFIRMED' ? 'Batch confirmed on Preprod.' : 'Signature accepted. Refresh to check Preprod confirmation.');
  }

  return <section className="card" aria-labelledby="cardano-batches" aria-busy={busy !== null}>
    <div className="section-head">
      <h2 id="cardano-batches">Cardano Preprod batches</h2>
      <button type="button" className="btn secondary" disabled={busy !== null} onClick={() => run('loading', () => load())}>Refresh batches</button>
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {page && !page.providerConfigured && <p className="muted">Configure a Preprod provider to submit and verify transactions.</p>}
    {page && !page.items.length && <p className="empty">No batches prepared yet.</p>}
    {page?.items.map(batch => <div className="record" key={batch.id}>
      <div className="min-w-0">
        <strong>{batch.recordCount} record {batch.recordCount === 1 ? 'version' : 'versions'}</strong>
        <div className="record-meta [overflow-wrap:anywhere]">Merkle root {batch.root}</div>
        {batch.status === 'SUBMITTED' && !batch.submittedAt && <p className="muted">Awaiting provider acknowledgement</p>}
        {batch.confirmedAt && <p className="muted">Confirmed {new Date(batch.confirmedAt).toLocaleString()}</p>}
        {batch.errorCode && <p className="muted">{statusLabel(batch.errorCode)}</p>}
      </div>
      <div className="actions">
        <span className="pill" data-tone={batch.status === 'CONFIRMED' ? 'success' : batch.status === 'FAILED' ? 'error' : undefined}>{statusLabel(batch.status)}</span>
        {batch.explorerUrl && <a className="btn secondary" href={batch.explorerUrl} target="_blank" rel="noreferrer">View transaction ↗</a>}
        {page.canSubmit && (batch.status === 'PENDING' || batch.errorCode === 'TRANSACTION_EXPIRED') &&
          <button type="button" className="btn" disabled={busy !== null} onClick={() => run(batch.id, () => sign(batch))}>
            {busy === batch.id ? 'Waiting for Lace…' : 'Sign and submit with Lace'}
          </button>}
      </div>
    </div>)}
    {page?.nextCursor && <button type="button" className="btn secondary" disabled={busy !== null}
      onClick={() => run('loading', () => load(page.nextCursor))}>Older batches</button>}
  </section>;
}
