'use client';

import { useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/auth';
import { resourceLabel, statusLabel } from '@/lib/display-labels';
import { labReportResource, readLabReport, type LabReportDraft } from '@/lib/lab-report';
import { TextField } from './onboarding-fields';
import { CardanoIntegrity } from './cardano-integrity';

type RecordSummary = { id: string; revisionId: string; recordVersion: number; resourceType: string; anchorStatus: string };
type RecordDetail = RecordSummary & { resource: Record<string, unknown> };
type RecordPage = { items: RecordSummary[]; nextCursor: string | null };
type PatientSummary = { id: string; displayName: string; dateOfBirth: string | null };
const templates: Record<string, object> = {
  Consultation: { resourceType: 'Encounter', status: 'finished',
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' }, reasonCode: [{ text: '' }] },
  Diagnosis: { resourceType: 'Condition', code: { text: '' } },
  Allergy: { resourceType: 'AllergyIntolerance', code: { text: '' } },
  Prescription: { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { text: '' } },
  Observation: { resourceType: 'Observation', status: 'final', code: { text: '' } },
};

function readAttachment(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.onerror = () => reject(new Error('Unable to read the document.'));
    reader.readAsDataURL(file);
  });
}

export function LocalRecords({ patientId, idPattern, onPatientChange }: {
  patientId: string; idPattern: string; onPatientChange: (id: string) => void;
}) {
  const [page, setPage] = useState<{ patientId: string; data: RecordPage } | null>(null);
  const [selected, setSelected] = useState<RecordDetail | null>(null);
  const [profile, setProfile] = useState<PatientSummary | null>(null);
  const [draft, setDraft] = useState('');
  const [labReport, setLabReport] = useState<LabReportDraft | null>(null);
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
    const report = readLabReport(record.resource);
    const conclusion = record.resource.conclusion;
    setLabReport(report?.title && (conclusion === undefined || typeof conclusion === 'string')
      ? { title: report.title, conclusion: report.conclusion } : null);
    setDraft(JSON.stringify(record.resource, null, 2));
  }

  function resetEditor() {
    setSelected(null);
    setDraft('');
    setLabReport(null);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      let resource: Record<string, unknown>;
      if (labReport) {
        const report = labReportResource(labReport, selected?.resource);
        if (!report.code.text) throw new Error('Enter a lab report title.');
        resource = report;
      } else {
        try { resource = JSON.parse(draft); } catch { throw new Error('Enter valid FHIR resource JSON.'); }
        if (!resource || typeof resource !== 'object' || Array.isArray(resource))
          throw new Error('The FHIR resource must be a JSON object.');
      }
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
      resetEditor();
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
      resetEditor();
      void run(async () => {
        const result = await api<{ patient: PatientSummary }>(`/patients/${patientId}/local-timeline`);
        setProfile(result.patient);
        await load(patientId);
      });
    }}>
      <TextField label="Patient ID" required pattern={idPattern} value={patientId} disabled={busy}
        onChange={event => { resetEditor(); onPatientChange(event.target.value); }} />
      <button className="btn secondary" disabled={busy}>{busy ? 'Working…' : 'Load my records for this patient'}</button>
    </form>
    {profile?.id === patientId && <p className="field">
      <strong>{profile.displayName}</strong>{profile.dateOfBirth && ` · Born ${profile.dateOfBirth.slice(0, 10)}`}
    </p>}
    {visiblePage?.items.length === 0 && <p className="empty">You have no records for this patient.</p>}
    {visiblePage?.items.map(record => <div className="record" key={record.id}>
      <div><strong>{resourceLabel(record.resourceType)}</strong><div className="record-meta">
        Version {record.recordVersion} · {statusLabel(record.anchorStatus)} · {record.id}
      </div></div>
      <button className="btn secondary" disabled={busy} onClick={() => run(() => edit(record.id))}>Open and edit</button>
    </div>)}
    {visiblePage?.nextCursor && <button className="btn secondary" disabled={busy}
      onClick={() => run(() => load(patientId, visiblePage.nextCursor!))}>More records</button>}
    {selected && <CardanoIntegrity key={selected.revisionId} revisionId={selected.revisionId} anchorStatus={selected.anchorStatus} />}
    {visiblePage && <form onSubmit={save} className="field">
      {!selected && <div className="form-grid">
        <label className="field">Clinical record template<select className="input" disabled={busy} value={labReport ? 'Lab report' : ''}
          onChange={event => {
            const name = event.target.value;
            const isLabReport = name === 'Lab report';
            setLabReport(isLabReport ? { title: '', conclusion: '' } : null);
            setDraft(name && !isLabReport ? JSON.stringify(templates[name], null, 2) : '');
          }}>
          <option value="">Choose template</option>
          <option>Lab report</option>
          {Object.keys(templates).map(name => <option key={name}>{name}</option>)}
        </select></label>
        {!labReport && <TextField label="Attach PDF or PNG (up to 128 KiB)" type="file" accept="application/pdf,image/png" disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void run(async () => {
              if (file.size > 131072 || !['application/pdf', 'image/png'].includes(file.type))
                throw new Error('Select a PDF or PNG of up to 128 KiB.');
              const data = await readAttachment(file);
              setDraft(JSON.stringify({ resourceType: 'DocumentReference', status: 'current',
                content: [{ attachment: { contentType: file.type, size: file.size, data } }] }, null, 2));
            });
          }} />}
      </div>}
      {labReport ? <>
        {selected && <p className="record-meta">Editing version {selected.recordVersion}. Saving creates a new version.</p>}
        <TextField label="Lab report title" name="labReportTitle" required maxLength={1024} disabled={busy} value={labReport.title}
          onChange={event => setLabReport({ ...labReport, title: event.target.value })} />
        <label className="field">Result or conclusion (optional)
          <textarea className="input" name="labReportConclusion" rows={5} maxLength={262144} disabled={busy} value={labReport.conclusion}
            onChange={event => setLabReport({ ...labReport, conclusion: event.target.value })} />
        </label>
      </> : <label className="field">{selected ? `Edit ${resourceLabel(selected.resourceType)} (version ${selected.recordVersion})` : 'New FHIR R4 record'}
        <textarea className="input" rows={9} required maxLength={262144} disabled={busy} value={draft}
          placeholder={'{ "resourceType": "Condition", "code": { "text": "Clinical finding" } }'}
          onChange={event => setDraft(event.target.value)} />
      </label>}
      <div className="actions">
        <button className="btn" disabled={busy}>{selected ? 'Save revision' : 'Create record'}</button>
        {labReport && <button type="button" className="btn secondary" disabled={busy} onClick={() => {
          setDraft(JSON.stringify(labReportResource(labReport, selected?.resource), null, 2));
          setLabReport(null);
        }}>Edit FHIR JSON</button>}
        {selected && <button type="button" className="btn secondary" disabled={busy}
          onClick={resetEditor}>Close editor</button>}
      </div>
    </form>}
  </section>;
}
