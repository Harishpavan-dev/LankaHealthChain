'use client';

import { useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/auth';
import { resourceLabel, statusLabel } from '@/lib/display-labels';
import { TextField } from './onboarding-fields';

type RecordSummary = { id: string; recordVersion: number; resourceType: string; anchorStatus: string };
type RecordDetail = RecordSummary & { resource: Record<string, unknown> };
type RecordPage = { items: RecordSummary[]; nextCursor: string | null };

export function LocalRecords({ patientId, idPattern, onPatientChange }: {
  patientId: string; idPattern: string; onPatientChange: (id: string) => void;
}) {
  const [page, setPage] = useState<{ patientId: string; data: RecordPage } | null>(null);
  const [selected, setSelected] = useState<RecordDetail | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<{ body: string; id: string } | null>(null);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    setError('');
    try { await task(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function load(id: string, cursor?: string) {
    const params = new URLSearchParams({ patientId: id });
    if (cursor) params.set('cursor', cursor);
    const data = await api<RecordPage>(`/records/local?${params}`);
    setPage(previous => ({ patientId: id, data: cursor && previous
      ? { ...data, items: [...previous.data.items, ...data.items] } : data }));
  }

  async function edit(id: string) {
    const record = await api<RecordDetail>(`/records/local/${id}`);
    setSelected(record);
    setDraft(JSON.stringify(record.resource, null, 2));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      let resource: Record<string, unknown>;
      try { resource = JSON.parse(draft); } catch { throw new Error('Enter valid FHIR resource JSON.'); }
      if (!resource || typeof resource !== 'object' || Array.isArray(resource))
        throw new Error('The FHIR resource must be a JSON object.');
      if (selected) {
        await api(`/records/${selected.id}`, { method: 'PATCH', body: JSON.stringify({ expectedVersion: selected.recordVersion, resource }) });
      } else {
        const body = JSON.stringify({ patientId, resource });
        if (pending.current?.body !== body) pending.current = { body, id: crypto.randomUUID() };
        await api('/records', { method: 'POST', body: JSON.stringify({
          patientId, resource: { ...resource, id: resource.id ?? pending.current.id },
        }) });
        pending.current = null;
      }
      setSelected(null);
      setDraft('');
      setNotice('Medical record saved.');
      await load(patientId);
    });
  }

  const visiblePage = page?.patientId === patientId ? page.data : null;
  return <section className="card" aria-labelledby="local-records" aria-busy={busy}>
    <h2 id="local-records">Your clinical records</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <form onSubmit={event => {
      event.preventDefault();
      setSelected(null);
      setDraft('');
      void run(() => load(patientId));
    }}>
      <TextField label="Patient ID" required pattern={idPattern} value={patientId} disabled={busy}
        onChange={event => { setSelected(null); setDraft(''); onPatientChange(event.target.value); }} />
      <button className="btn secondary" disabled={busy}>{busy ? 'Working…' : 'Load my records for this patient'}</button>
    </form>
    {visiblePage?.items.length === 0 && <p className="empty">You have no records for this patient.</p>}
    {visiblePage?.items.map(record => <div className="record" key={record.id}>
      <div><strong>{resourceLabel(record.resourceType)}</strong><div className="record-meta">
        Version {record.recordVersion} · {statusLabel(record.anchorStatus)} · {record.id}
      </div></div>
      <button className="btn secondary" disabled={busy} onClick={() => run(() => edit(record.id))}>Open and edit</button>
    </div>)}
    {visiblePage?.nextCursor && <button className="btn secondary" disabled={busy}
      onClick={() => run(() => load(patientId, visiblePage.nextCursor!))}>More records</button>}
    {visiblePage && <form onSubmit={save} className="field">
      <label className="field">{selected ? `Edit ${resourceLabel(selected.resourceType)} (version ${selected.recordVersion})` : 'New FHIR R4 record'}
        <textarea className="input" rows={9} required maxLength={262144} value={draft}
          placeholder={'{ "resourceType": "Condition", "code": { "text": "Clinical finding" } }'}
          onChange={event => setDraft(event.target.value)} />
      </label>
      <div className="actions">
        <button className="btn" disabled={busy}>{selected ? 'Save revision' : 'Create record'}</button>
        {selected && <button type="button" className="btn secondary" disabled={busy}
          onClick={() => { setSelected(null); setDraft(''); }}>Close editor</button>}
      </div>
    </form>}
  </section>;
}
