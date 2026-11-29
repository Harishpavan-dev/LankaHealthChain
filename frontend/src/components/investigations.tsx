'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';
import { formValues, TextField } from './onboarding-fields';
import { addPage, pagePath, useWorkflow, type ResultPage } from './workflow-state';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

type AuditCase = { id: string; status: string; severity: string; category: string; finding?: string;
  event: { id: string; action: string; outcome: string; createdAt: string } | null };
const path = '/security-audit/cases';

export function Investigations({ eventId }: { eventId: string }) {
  const [page, setPage] = useState<ResultPage<AuditCase> | null>(null);
  const [notice, setNotice] = useState('');
  const { pending, error, run } = useWorkflow();
  async function load(cursor?: string | null) {
    const page = await api<ResultPage<AuditCase>>(pagePath(path, cursor));
    setPage(previous => addPage(previous, page, cursor));
  }
  useEffect(() => { void run(() => load()); }, []);

  return <Card aria-labelledby="investigations" aria-busy={pending}>
    <CardHeader><CardTitle id="investigations">Investigations</CardTitle></CardHeader>
    <CardContent>
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      <form onSubmit={event => {
        event.preventDefault(); const form = event.currentTarget;
        const body = JSON.stringify(formValues(form));
        void run(async () => {
          await api(path, { method: 'POST', body });
          setNotice('Investigation opened.'); form.reset(); await load();
        });
      }}>
        <div className="form-grid">
          <TextField label="Audit event ID" key={eventId} name="eventId" defaultValue={eventId} required />
          <label className="field">Category<select name="category" className="input">
            <option value="UNUSUAL_ACCESS">Unusual access</option><option value="INTEGRITY_FAILURE">Integrity failure</option>
            <option value="POLICY_REVIEW">Policy review</option>
          </select></label>
        </div>
        <button className="btn" disabled={pending}>Open investigation</button>
      </form>
      {!page && pending && <p role="status">Loading investigations…</p>}
      {page?.items.length === 0 && <p className="empty">No open or resolved investigations.</p>}
      {page?.items.map(row => <details key={row.id} className="record-detail">
        <summary>{statusLabel(row.category)} · {statusLabel(row.status)} · {statusLabel(row.severity)}</summary>
        {row.event && <p className="record-meta">{statusLabel(row.event.action)} · {statusLabel(row.event.outcome)} · {new Date(row.event.createdAt).toLocaleString()}</p>}
        {row.finding && <p>{statusLabel(row.finding)}</p>}
        {row.status !== 'RESOLVED' && <form onSubmit={event => {
          event.preventDefault();
          const body = JSON.stringify(formValues(event.currentTarget));
          void run(async () => {
            await api(path + '/' + row.id, { method: 'PATCH', body });
            setNotice('Investigation updated.'); await load();
          });
        }}>
          <div className="form-grid">
            <label className="field">Status<select className="input" name="status">
              <option value="IN_REVIEW">In review</option><option value="RESOLVED">Resolved</option>
            </select></label>
            <label className="field">Severity<select className="input" name="severity" defaultValue={row.severity}>
              {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
            </select></label>
            <label className="field">Finding<select className="input" name="finding" defaultValue={row.finding ?? ''}>
              <option value="">None yet</option>
              {['AUTHORIZED', 'POLICY_VIOLATION', 'FOLLOW_UP_REQUIRED'].map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
            </select></label>
          </div>
          <button className="btn secondary" disabled={pending}>Save investigation</button>
        </form>}
      </details>)}
      {page?.nextCursor && <button className="btn secondary" disabled={pending} onClick={() => run(() => load(page.nextCursor))}>More investigations</button>}
    </CardContent>
  </Card>;
}
