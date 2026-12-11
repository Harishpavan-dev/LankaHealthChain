'use client';

import { useState } from 'react';
import { ArrowRight, Check, Circle, Database, FileText, KeyRound, Layers, LockKeyhole, Network, Server, ShieldCheck, UserRound } from 'lucide-react';
import { architecture, howStages } from '@/lib/landing-content';
import { RequestDetails, consentChecks } from './journey';

export function HowExplorer() {
  const [index, setIndex] = useState(0);
  const [technical, setTechnical] = useState(false);

  return <div className="lh-how">
    <ol className="lh-how-stages">
      {howStages.map(({ title }, stage) => <li key={title}>
        <button type="button" aria-current={index === stage ? 'step' : undefined} onClick={() => setIndex(stage)}><span>{stage + 1}</span>{title}</button>
      </li>)}
    </ol>
    <div className="lh-exhibit lh-how-panel">
      <div role="group" aria-label="Explanation mode" className="lh-segment">
        <button type="button" aria-pressed={!technical} onClick={() => setTechnical(false)}>Simple explanation</button>
        <button type="button" aria-pressed={technical} onClick={() => setTechnical(true)}>Technical explanation</button>
      </div>
      <div aria-live="polite"><h3>{howStages[index].title}</h3><p>{howStages[index][technical ? 'technical' : 'simple']}</p></div>
    </div>
  </div>;
}

const states = {
  idle: 'Ready for a request.',
  pending: 'Awaiting Arun’s decision.',
  approved: 'A scoped local grant is active.',
  denied: 'Access denied. The record remains private.',
  revoked: 'Consent revoked. Future reads under this grant are blocked.',
  expired: 'The access window ended. Future reads under this grant are blocked.',
};

export function MidnightExplorer() {
  const [status, setStatus] = useState<keyof typeof states>('idle');

  return <div className="lh-exhibit lh-private">
    <p className="lh-exhibit-label"><LockKeyhole aria-hidden="true" /> Local consent simulation · Isolated Ledger 9 flow verified; public testnet deployment pending</p>
    <div className="lh-private-actors">
      <div><UserRound aria-hidden="true" /><div><strong>Dr. Anjali</strong><span>Requesting clinician</span></div></div>
      <ArrowRight aria-hidden="true" />
      <div><KeyRound aria-hidden="true" /><div><strong>Scoped grant</strong><span>Local policy</span></div></div>
      <ArrowRight aria-hidden="true" />
      <div><UserRound aria-hidden="true" /><div><strong>Arun</strong><span>Patient decision</span></div></div>
    </div>
    <RequestDetails compact />
    <div className="lh-actions">
      <button className="lh-button" type="button" disabled={status === 'pending' || status === 'approved'} onClick={() => setStatus('pending')}>Request access</button>
      <button className="lh-button lh-secondary" type="button" disabled={status !== 'pending'} onClick={() => setStatus('approved')}>Approve</button>
      <button className="lh-button lh-secondary" type="button" disabled={status !== 'pending'} onClick={() => setStatus('denied')}>Deny</button>
      <button className="lh-button lh-secondary" type="button" disabled={status !== 'approved'} onClick={() => setStatus('revoked')}>Revoke</button>
      <button className="lh-button lh-secondary" type="button" disabled={status !== 'approved'} onClick={() => setStatus('expired')}>Expire consent</button>
    </div>
    <p className={`lh-callout ${status === 'approved' ? 'success' : ''}`} role="status"><ShieldCheck aria-hidden="true" /> {states[status]}</p>
    <details className="lh-details"><summary>What the authorization layer checks</summary>
      <ul className="lh-check-list">{consentChecks.map(check => <li key={check}><Circle aria-hidden="true" /> {check}</li>)}</ul>
    </details>
  </div>;
}

const layerIcons = [Layers, KeyRound, Server, Database, FileText, Network, LockKeyhole, ShieldCheck];

export function ArchitectureExplorer() {
  return <div className="lh-architecture-explorer">
    {architecture.map(({ name, stack, detail, data, connection, status }, index) => {
      const Icon = layerIcons[index];
      return <details name="lh-architecture" className="lh-details lh-layer" key={name} open={index === 0 ? true : undefined}>
        <summary><span className="lh-layer-icon"><Icon aria-hidden="true" /></span><span><strong>{name}</strong><small>{stack}</small></span><span className="lh-layer-status">{status}</span></summary>
        <div className="lh-layer-body"><p>{detail}</p><dl><div><dt>Data handled</dt><dd>{data}</dd></div><div><dt>Connection and security</dt><dd>{connection}</dd></div></dl></div>
      </details>;
    })}
  </div>;
}

const securityStages = [
  ['Authenticated doctor', 'Keycloak identifies the actor. NestJS validates the signed access token before processing the request.'],
  ['Role authorization', 'The server checks the role in the authenticated token and confirms the clinician is eligible. A login alone grants no clinical access.'],
  ['Hospital context', 'The request is bound to an active treating membership. Separate clinical domains limit what the actor can read.'],
  ['Patient consent', 'A valid grant is bound to the patient, doctor, institution, purpose and duration. Expiry, denial or revocation blocks new exchange reads.'],
  ['Record scope validation', 'The API confines the request to the approved resource types and rechecks consent before returning results.'],
  ['Authorized hospital API', 'Core serves newer records. Allowlisted legacy adapters are called with service authentication. A live deployment requires TLS and managed credentials.'],
  ['Medical record retrieval', 'The permitted FHIR revision comes from authorized off-chain storage. Other clinical resources stay outside the response.'],
  ['Integrity verification', 'The local commitment and patient reference are checked. Confirmed Cardano evidence, when available, can provide a separate check.'],
  ['Audit event', 'The outcome is logged. Patients can review their access history and auditors see de-identified events.'],
] as const;

export function SecurityExplorer() {
  return <ol className="lh-security-path" aria-label="Security checks in order">
    {securityStages.map(([title, body], index) => <li key={title}>
      <details name="lh-security" className="lh-details" open={index === 0 ? true : undefined}>
        <summary><span className="lh-security-number">{String(index + 1).padStart(2, '0')}</span><strong>{title}</strong></summary>
        <p><Check aria-hidden="true" />{body}</p>
      </details>
    </li>)}
  </ol>;
}
