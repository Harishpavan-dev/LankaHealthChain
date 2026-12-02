'use client';

import { useState } from 'react';
import { Boxes, FileText, GitBranch, ShieldCheck, ShieldX } from 'lucide-react';
import { buildTree, generateCommitments, hex, proofDocuments, verifyDocument } from '@/lib/landing-merkle';

export default function MerkleExplorer() {
  const [commitments, setCommitments] = useState<Awaited<ReturnType<typeof generateCommitments>>>([]);
  const [tree, setTree] = useState<Awaited<ReturnType<typeof buildTree>>>();
  const [selected, setSelected] = useState<string>(proofDocuments[0].id);
  const [changed, setChanged] = useState(false);
  const [result, setResult] = useState<'valid' | 'invalid' | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function calculate(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setResult('');
    try {
      await action();
    } catch {
      setError('The calculation could not finish. Web Crypto requires HTTPS or localhost. Try again on a secure origin.');
    } finally {
      setBusy(false);
    }
  }

  function generate() {
    return calculate(async () => {
      setCommitments(await generateCommitments());
      setTree(undefined);
      setChanged(false);
    });
  }

  const root = tree?.layers.at(-1)?.[0];
  return <div className="lh-exhibit" aria-busy={busy}>
    <p className="lh-exhibit-label"><GitBranch aria-hidden="true" /> Conceptual architecture demonstration</p>
    <div className="lh-merkle-documents" role="group" aria-label="Select a synthetic document">
      {proofDocuments.map((document, index) => <button type="button" key={document.id} aria-pressed={selected === document.id} disabled={busy} onClick={() => { setSelected(document.id); setResult(''); setChanged(false); }}>
        <FileText aria-hidden="true" /><strong>{document.label}</strong><span>{document.hospital}</span>
        {commitments[index] && <code>{hex(commitments[index].hash).slice(0, 12)}…</code>}
      </button>)}
    </div>
    {tree && root && <div className="lh-merkle-root">
      <div><Boxes aria-hidden="true" /> <strong>Batch Merkle root</strong></div>
      <code>{hex(root)}</code>
      <div className="lh-merkle-branches">{tree.layers[1].map(hash => <code key={hex(hash)}>{hex(hash).slice(0, 12)}…</code>)}</div>
    </div>}
    <div className="lh-actions">
      <button type="button" className="lh-button" disabled={busy} onClick={generate}>Generate commitments</button>
      <button type="button" className="lh-button lh-secondary" disabled={busy || !commitments.length} onClick={() => calculate(async () => setTree(await buildTree(commitments)))}>Build Merkle tree</button>
      <button type="button" className="lh-button lh-secondary" disabled={busy || !tree} onClick={() => tree && calculate(async () => setResult(await verifyDocument(tree, selected, changed) ? 'valid' : 'invalid'))}>Verify record</button>
    </div>
    <label className="lh-toggle"><input type="checkbox" checked={changed} disabled={busy || !tree} onChange={event => { setChanged(event.target.checked); setResult(''); }} /> Simulate tampering</label>
    <div role="status" className="lh-exhibit-status">
      {busy && 'Computing SHA-256 in your browser…'}
      {error && <p className="lh-callout error">{error}</p>}
      {result === 'valid' && <p className="lh-callout success"><ShieldCheck aria-hidden="true" /> Local proof matches the stored batch root.</p>}
      {result === 'invalid' && <p className="lh-callout error"><ShieldX aria-hidden="true" /> Verification failed. The changed revision does not match the batch root.</p>}
    </div>
  </div>;
}
