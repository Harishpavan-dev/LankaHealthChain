'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';
import { formValues, TextField } from './onboarding-fields';
import { addPage, pagePath, useWorkflow, type ResultPage } from './workflow-state';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

type Request = { id: string; projectName: string; purpose: string; durationDays: number; status: string; authorizationReference?: string };

export function ResearchRequests({ reviewer = false }: { reviewer?: boolean }) {
  const path = reviewer ? '/admin/research-requests' : '/research/requests';
  const [page, setPage] = useState<ResultPage<Request> | null>(null);
  const [message, setMessage] = useState('');
  const { pending, error, run } = useWorkflow();
  async function load(cursor?: string | null) {
    const page = await api<ResultPage<Request>>(pagePath(path, cursor));
    setPage(previous => addPage(previous, page, cursor));
  }
  useEffect(() => { void run(() => load()); }, [path]);

  return <Card aria-labelledby="research-requests" aria-busy={pending}>
    <CardHeader><CardTitle id="research-requests">{reviewer ? 'Pending research proposals' : 'Research requests'}</CardTitle></CardHeader>
    <CardContent>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {!reviewer && <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = formValues(form);
        void run(async () => {
          await api(path, { method: 'POST', body: JSON.stringify({ ...values, durationDays: Number(values.durationDays) }) });
          form.reset();
          setMessage('Research request submitted for review.');
          await load();
        });
      }}>
        <div className="form-grid">
          <TextField label="Project title" name="projectName" minLength={5} maxLength={120} required />
          <TextField label="Data access duration (days)" name="durationDays" type="number" min={1} max={180} required />
          <TextField label="Authorization reference (optional)" name="authorizationReference" maxLength={160} />
        </div>
        <label className="field">Purpose and study scope<textarea className="input" name="purpose" minLength={10} maxLength={500} required /></label>
        <p className="muted">Dataset requested is the synthetic aggregate FHIR distribution.</p>
        <button className="btn" disabled={pending}>Submit research request</button>
      </form>}
      {!page && pending && <p role="status">Loading research requests…</p>}
      {page?.items.length === 0 && <p className="empty">No research requests to display.</p>}
      {page?.items.map(item => <article className="record" key={item.id}>
        <div><strong>{item.projectName}</strong><p className="record-meta">{item.purpose}</p>
          <p className="record-meta">{item.durationDays} days · {statusLabel(item.status)}</p>
          {item.authorizationReference && <p className="record-meta">{item.authorizationReference}</p>}
        </div>
        {reviewer && <div className="actions">{(['APPROVED', 'REJECTED'] as const).map(status => <button key={status}
          className="btn secondary" disabled={pending} onClick={() => {
            if (!window.confirm(`${status === 'APPROVED' ? 'Approve' : 'Reject'} this research request?`)) return;
            void run(async () => {
              await api(path + '/' + item.id, { method: 'PATCH', body: JSON.stringify({ status }) });
              setMessage('Research decision saved.');
              await load();
            });
          }}>{status === 'APPROVED' ? 'Approve' : 'Reject'}</button>)}</div>}
      </article>)}
      {page?.nextCursor && <button className="btn secondary" disabled={pending} onClick={() => run(() => load(page.nextCursor))}>More requests</button>}
    </CardContent>
  </Card>;
}
