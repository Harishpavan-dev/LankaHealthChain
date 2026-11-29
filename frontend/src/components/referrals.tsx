'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';
import { TextField } from './onboarding-fields';
import { addPage, pagePath, useWorkflow, type ResultPage } from './workflow-state';

type Hospital = { id: string; name: string };
type Referral = {
  id: string; patientId: string; status: string; category: string; createdAt: string;
  source: Hospital; destination: Hospital; direction?: 'OUTGOING' | 'INCOMING';
};

export function Referrals({ patientId }: { patientId?: string }) {
  const patientView = patientId === undefined;
  const path = patientView ? '/patients/me/referrals' : '/referrals';
  const [page, setPage] = useState<ResultPage<Referral> | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [saved, setSaved] = useState('');
  const retry = useRef<{ body: string; id: string } | null>(null);
  const { pending, error, run } = useWorkflow();

  async function load(cursor?: string | null) {
    const next = await api<ResultPage<Referral>>(pagePath(path, cursor));
    setPage(previous => addPage(previous, next, cursor));
  }

  useEffect(() => {
    void run(async () => {
      await load();
      if (!patientView) setHospitals(await api<Hospital[]>('/hospitals'));
    });
  }, [path, patientView]);

  function decision(referral: Referral, value: string) {
    void run(async () => {
      await api(path + '/' + referral.id, { method: 'PATCH', body: JSON.stringify({ decision: value }) });
      setSaved('Referral updated.');
      await load();
    });
  }

  return <section className="card" aria-labelledby="referrals" aria-busy={pending}>
    <h2 id="referrals">Referrals</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    {saved && <p className="notice" role="status">{saved}</p>}
    {!patientView && <form onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      const body = JSON.stringify(values);
      if (retry.current?.body !== body) retry.current = { body, id: crypto.randomUUID() };
      void run(async () => {
        await api(path, { method: 'POST', body: JSON.stringify({ ...values, id: retry.current!.id }) });
        retry.current = null;
        form.reset();
        setSaved('Referral sent for patient review.');
        await load();
      });
    }}><div className="form-grid">
      <TextField label="Patient UUID" key={patientId} name="patientId" defaultValue={patientId} required />
      <label className="field">Destination hospital<select className="input" name="destinationHospitalId" required>
        <option value="">Select hospital</option>{hospitals.map(hospital => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
      </select></label>
      <label className="field">Referral category<select className="input" name="category">
        <option value="CONSULTATION">Consultation</option><option value="FOLLOW_UP">Follow-up</option><option value="TRANSFER">Transfer</option>
      </select></label>
    </div><button className="btn" disabled={pending || !hospitals.length}>Create referral</button></form>}
    {!page && pending && <p role="status">Loading referrals…</p>}
    {page?.items.length === 0 && <p className="empty">No referrals to display.</p>}
    {page?.items.map(row => <article className="record" key={row.id}>
      <div><strong>{row.source.name} → {row.destination.name}</strong>
        <p className="record-meta">{statusLabel(row.category)} · {statusLabel(row.status)} · {new Date(row.createdAt).toLocaleDateString()}</p>
        {!patientView && <p className="record-meta">{row.patientId}</p>}
      </div>
      <div className="actions">
        {patientView && row.status === 'PATIENT_REVIEW' && <>
          <button className="btn" disabled={pending} onClick={() => decision(row, 'SHARED')}>Share referral</button>
          <button className="btn secondary" disabled={pending} onClick={() => decision(row, 'DECLINED')}>Decline</button>
        </>}
        {row.direction === 'INCOMING' && row.status === 'SHARED' &&
          <button className="btn" disabled={pending} onClick={() => decision(row, 'ACCEPTED')}>Accept referral</button>}
        {row.direction === 'INCOMING' && row.status === 'ACCEPTED' &&
          <button className="btn" disabled={pending} onClick={() => decision(row, 'CLOSED')}>Close referral</button>}
        {row.direction === 'OUTGOING' && ['PATIENT_REVIEW', 'SHARED'].includes(row.status) &&
          <button className="btn secondary" disabled={pending} onClick={() => {
            if (window.confirm('Cancel this referral?')) decision(row, 'CANCELLED');
          }}>Cancel referral</button>}
      </div>
    </article>)}
    <button className="btn secondary" disabled={pending} onClick={() => run(() => load())}>Refresh referrals</button>
    {page?.nextCursor && <button className="btn secondary" disabled={pending} onClick={() => run(() => load(page.nextCursor))}>More referrals</button>}
  </section>;
}
