'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, auth, selectDoctorHospital } from '@/lib/auth';
import { Gate, Metric, Shell } from '@/components/portal';
import { resourceLabel, statusLabel } from '@/lib/display-labels';
import { PatientRegistration } from '@/components/patient-registration';
import { LocalRecords } from '@/components/local-records';
import { Referrals } from '@/components/referrals';
import { CardanoIntegrity } from '@/components/cardano-integrity';

type AccessRequest = { id: string; status: string; purpose: string; requestedTypes: string[]; createdAt: string; decisionDeadlineAt: string;
  emailStatus?: string; verificationMode: string; consent?: { midnightProofRef?: string } };
type Hospital = { id: string; name: string };
type PatientMatch = { patientId: string; displayName: string; maskedNic?: string };
type RecordResult = {
  recordId: string;
  recordVersion?: number;
  sourceHospital: string;
  resource: { resourceType: string };
  integrity: { localHash: string; cardano: string };
  consentVerification: string;
};
type RecordsPage = { items: RecordResult[]; nextCursor: string | null };
type Submission = { body: string; id: string };

const resourceTypes = ['Observation', 'DiagnosticReport', 'MedicationRequest', 'AllergyIntolerance', 'Condition', 'Encounter', 'DocumentReference'];

export function App() {
  return <Gate role="Doctor"><Dashboard /></Gate>;
}

type Membership = { id: string; hospital: { id: string; name: string } };
type MembershipPage = { items: Membership[]; nextCursor: string | null };

function Dashboard() {
  const [memberships, setMemberships] = useState<MembershipPage | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  async function load(cursor?: string, signal?: AbortSignal) {
    setError('');
    try {
      const page = await api<MembershipPage>(`/doctors/me/hospitals${cursor ? '?cursor=' + cursor : ''}`, { signal });
      if (signal?.aborted) return;
      if (!cursor) {
        const hospital = page.items[0]?.hospital.id;
        selectDoctorHospital(hospital);
        setSelected(hospital ?? '');
      }
      setMemberships(prior => cursor && prior ? { ...page, items: [...prior.items, ...page.items] } : page);
    } catch (error) { if (!signal?.aborted) setError(error instanceof Error ? error.message : String(error)); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => { controller.abort(); selectDoctorHospital(); };
  }, []);
  if (!memberships) return <Shell title="Clinical workspace" subtitle="Select your hospital." role="Doctor">
    {error ? <><p role="alert">{error}</p><button className="btn" onClick={() => load()}>Retry</button></> : <p role="status">Loading hospital assignments…</p>}
  </Shell>;
  return <ClinicalDashboard key={selected} receivingHospital={selected} scope={<>
    {error && <p role="alert">{error}</p>}
    {memberships.items.length > 0 && <label className="field">Treating hospital
      <select className="input" value={selected} onChange={event => {
        selectDoctorHospital(event.target.value);
        setSelected(event.target.value);
      }}>{memberships.items.map(({ hospital }) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}</select>
    </label>}
    {memberships.nextCursor && <button className="btn secondary" onClick={() => load(memberships.nextCursor!)}>More hospital assignments</button>}
  </>} />;
}

function ClinicalDashboard({ scope, receivingHospital }: { scope: React.ReactNode; receivingHospital: string }) {
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [patient, setPatient] = useState<PatientMatch>();
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [sourceHospitalId, setSourceHospitalId] = useState('');
  const recordPatientId = patient?.patientId ?? '';
  const [types, setTypes] = useState(['Observation', 'DiagnosticReport']);
  const [purpose, setPurpose] = useState('treatment');
  const [duration, setDuration] = useState('60');
  const [systolic, setSystolic] = useState('120');
  const [records, setRecords] = useState<RecordsPage | null>(null);
  const [activeRequest, setActiveRequest] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [accessBlocked, setAccessBlocked] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [refreshing, setRefreshing] = useState(true);
  const [action, setAction] = useState<'request' | 'record' | 'read' | 'lookup' | 'resend' | null>(null);
  const pendingRequest = useRef<Submission | null>(null);
  const pendingRecord = useRef<Submission | null>(null);
  const accountId = auth.tokenParsed?.sub;

  async function copyAccountId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopyStatus('Account ID copied.');
    } catch { setCopyStatus('Select the account ID to copy it manually.'); }
  }

  async function refresh(signal?: AbortSignal) {
    setRefreshing(true);
    setHistoryError('');
    try {
      setRequests(await api<AccessRequest[]>('/access-requests/mine', { signal }));
      setAccessBlocked(false);
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof ApiError && error.status === 403) {
        setAccessBlocked(true);
        setRequests(null);
        setRecords(null);
        setActiveRequest(null);
        setHistoryError(`${error.message}. Contact your hospital administrator.`);
      } else setHistoryError(String(error));
    }
    finally { if (!signal?.aborted) setRefreshing(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    api<Hospital[]>('/hospitals', { signal: controller.signal }).then(setHospitals).catch(error => {
      if (!controller.signal.aborted) setError(String(error));
    });
    return () => controller.abort();
  }, []);

  async function findPatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action) return;
    const form = event.currentTarget;
    const nic = String(new FormData(form).get('nic') ?? '');
    setPatient(undefined);
    setAction('lookup');
    setError('');
    try {
      setPatient(await api<PatientMatch>('/patients/nic-lookup', { method: 'POST', body: JSON.stringify({ nic }) }));
      form.reset();
    } catch (error) { setError(String(error)); }
    finally { setAction(null); }
  }

  async function resend(id: string) {
    setAction('resend');
    setError('');
    try {
      await api(`/access-requests/${id}/resend`, { method: 'POST' });
      setSuccess('A new approval email was queued.');
      await refresh();
    } catch (error) { setError(String(error)); }
    finally { setAction(null); }
  }

  async function createRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action || accessBlocked || !types.length || !patient || !sourceHospitalId) return;
    setAction('request');
    setError('');
    setSuccess('');
    try {
      const body = JSON.stringify({ patientId: patient.patientId, sourceHospitalId, purpose, requestedTypes: types,
        requestedDurationMinutes: Number(duration) });
      if (pendingRequest.current?.body !== body) pendingRequest.current = { body, id: crypto.randomUUID() };
      await api('/access-requests', { method: 'POST', body, headers: { 'Idempotency-Key': pendingRequest.current.id } });
      pendingRequest.current = null;
      setSuccess('Access request submitted for patient approval.');
      await refresh();
    } catch (error) { setError(String(error)); }
    finally { setAction(null); }
  }

  async function createObservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action || accessBlocked || !recordPatientId) return;
    setAction('record');
    setError('');
    setSuccess('');
    try {
      const patientId = recordPatientId.trim();
      const resource = {
        resourceType: 'Observation', status: 'final',
        category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs' }] }],
        code: { coding: [{ system: 'http://loinc.org', code: '8480-6', display: 'Systolic blood pressure' }] },
        valueQuantity: { value: Number(systolic), unit: 'mmHg', system: 'http://unitsofmeasure.org', code: 'mm[Hg]' },
      };
      const payload = JSON.stringify({ patientId, resource });
      if (pendingRecord.current?.body !== payload) pendingRecord.current = { body: payload, id: crypto.randomUUID() };
      const result = await api<{ id: string; anchorStatus: string }>('/records', {
        method: 'POST', body: JSON.stringify({ patientId, resource: { ...resource, id: pendingRecord.current.id } }),
      });
      pendingRecord.current = null;
      setSuccess(`Observation saved. Cardano anchor status is ${result.anchorStatus}.`);
    } catch (error) { setError(String(error)); }
    finally { setAction(null); }
  }

  async function getRecords(requestId: string, cursor?: string) {
    if (action || accessBlocked) return;
    setAction('read');
    setError('');
    setSuccess('');
    setActiveRequest(requestId);
    if (!cursor) setRecords(null);
    try {
      const query = new URLSearchParams({ limit: '25' });
      if (cursor) query.set('cursor', cursor);
      const page = await api<RecordsPage>(`/access-requests/${requestId}/records/page?${query}`);
      setRecords(prior => ({ ...page, items: cursor && prior ? [...prior.items, ...page.items] : page.items }));
    } catch (error) {
      setRecords(null);
      setActiveRequest(null);
      setError(String(error));
    } finally { setAction(null); }
  }

  return <Shell title="Clinical workspace" subtitle="Register patients, manage your records, and request access to records across hospitals." role="Doctor"
    sections={[
      ['patient-registration', 'Patient registration'],
      ['patient-lookup', 'Find enrolled patient'],
      ['request-title', 'Request access'],
      ['observation-title', 'Add an observation'],
      ['local-records', 'Your clinical records'],
      ['referrals', 'Referrals'],
      ['request-history', 'Previous requests'],
    ]}>
    {scope}
    {error && <p className="notice error" role="alert">{error}</p>}
    {historyError && <p className="notice error" role="alert">{historyError}</p>}
    {success && <p className="notice" role="status">{success}</p>}
    <div className="metric-grid">
      <Metric label="Access requests" value={requests?.length ?? '—'} href="#request-history" />
      <Metric label="Approved requests" value={requests?.filter(request => request.status === 'APPROVED').length ?? '—'} />
    </div>
    {!accessBlocked && <section className="card" aria-labelledby="patient-lookup">
      <h2 id="patient-lookup">Find an enrolled patient</h2>
      <form className="field" onSubmit={findPatient}>
        <label htmlFor="patient-nic">Sri Lankan NIC</label>
        <input id="patient-nic" name="nic" className="input" autoComplete="off" required maxLength={32} />
        <button className="btn secondary" disabled={action !== null}>Find patient</button>
      </form>
      {patient && <p className="notice" role="status">{patient.displayName} {patient.maskedNic}</p>}
    </section>}
    {!accessBlocked && <PatientRegistration onSelect={setPatient} />}
    <div className="form-pair">
      <form className="card" aria-labelledby="request-title" onSubmit={createRequest}>
        <h2 id="request-title">Request record access</h2>
        <p className="muted">{patient ? `${patient.displayName} ${patient.maskedNic ?? ''}` : 'Find a patient by NIC first.'}</p>
        <label className="field">Source hospital
          <select className="input" required value={sourceHospitalId} onChange={event => setSourceHospitalId(event.target.value)}>
            <option value="">Select the hospital holding the records</option>
            {hospitals.filter(hospital => hospital.id !== receivingHospital).map(hospital =>
              <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
          </select>
        </label>
        <div className="form-grid">
          <div className="field"><label htmlFor="request-purpose">Purpose</label><select id="request-purpose" className="input" value={purpose} onChange={event => setPurpose(event.target.value)}><option value="treatment">Treatment</option><option value="follow-up">Follow-up</option></select></div>
          <div className="field"><label htmlFor="request-duration">Access duration (minutes)</label><input id="request-duration" className="input" type="number" required min="10" max="1440" value={duration} onChange={event => setDuration(event.target.value)} /></div>
        </div>
        <fieldset className="field">
          <legend>Requested FHIR resource types</legend>
          <div className="actions">{resourceTypes.map(type => <label key={type} className="check-label"><input type="checkbox" checked={types.includes(type)} onChange={event => setTypes(event.target.checked ? [...types, type] : types.filter(t => t !== type))} /> {resourceLabel(type)}</label>)}</div>
        </fieldset>
        <button className="btn" disabled={action !== null || accessBlocked || !types.length || !patient}>{action === 'request' ? 'Submitting…' : 'Submit approval request'}</button>
      </form>

      <div>
        <form className="card" aria-labelledby="observation-title" onSubmit={createObservation}>
          <h2 id="observation-title">Add a blood pressure observation</h2>
          <div className="form-grid">
            <p className="muted">{patient ? `${patient.displayName} ${patient.maskedNic ?? ''}` : 'Find a patient by NIC first.'}</p>
            <div className="field"><label htmlFor="systolic">Systolic pressure (mmHg)</label><input id="systolic" className="input" type="number" required min="1" max="300" value={systolic} onChange={event => setSystolic(event.target.value)} /></div>
          </div>
          <button className="btn" disabled={action !== null || accessBlocked || !patient}>{action === 'record' ? 'Saving…' : 'Save observation'}</button>
        </form>
        {accountId && <details className="card">
          <summary className="record-title">My enrollment details</summary>
          <p className="muted">Share this Keycloak account ID with your hospital administrator to link your doctor profile.</p>
          <code className="account-id">{accountId}</code>
          <button className="btn secondary" onClick={() => copyAccountId(accountId)}>Copy account ID</button>
          {copyStatus && <p className="muted" role="status">{copyStatus}</p>}
        </details>}
      </div>
    </div>
    {!accessBlocked && <LocalRecords patientId={recordPatientId} />}
    {!accessBlocked && <Referrals patientId={recordPatientId} />}

    <div className="section-head"><h2 id="request-history">Previous requests</h2><button className="btn secondary" disabled={refreshing || action !== null} onClick={() => refresh()}>{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
    <section className="card" aria-labelledby="request-history" aria-busy={refreshing}>
      {!requests && refreshing && <p className="empty" role="status">Loading access requests…</p>}
      {requests?.length === 0 && <p className="empty">No requests submitted yet.</p>}
      {requests?.map(request => <div className="record" key={request.id}>
        <div><div className="record-title">{statusLabel(request.purpose)} · {request.requestedTypes.map(resourceLabel).join(', ')}</div><div className="record-meta">{request.status === 'PENDING' && Date.parse(request.decisionDeadlineAt) <= Date.now() ? 'Expired' : statusLabel(request.status)} · Requested {new Date(request.createdAt).toLocaleString()} · Approval deadline {new Date(request.decisionDeadlineAt).toLocaleString()}</div></div>
        {request.verificationMode === 'MIDNIGHT' && <span className="record-meta">
          {request.status === 'APPROVED' && request.consent?.midnightProofRef ? 'Midnight confirmed' : `Midnight · ${statusLabel(request.status)}`}
          {request.emailStatus && ` · Email ${statusLabel(request.emailStatus)}`}
        </span>}
        {request.status === 'PENDING' && request.emailStatus && <button className="btn secondary"
          disabled={action !== null} onClick={() => resend(request.id)}>Resend email</button>}
        {request.status === 'APPROVED' && <button className="btn" disabled={action !== null} onClick={() => getRecords(request.id)}>View records</button>}
      </div>)}
    </section>
    {activeRequest && <section className="card" aria-busy={action === 'read'}>
      <h2>Authorized records</h2>
      {!records && <p className="empty" role="status">Loading authorized records…</p>}
      {records?.items.length === 0 && <p className="empty">No matching records for this request.</p>}
      {records?.items.map(record => <details key={record.recordId} className="record-detail">
        <summary>{resourceLabel(record.resource.resourceType)} · {record.sourceHospital}{record.recordVersion ? ` · Version ${record.recordVersion}` : ''}</summary>
        <p className="muted">Local integrity {record.integrity.localHash}</p>
        {record.consentVerification === 'MIDNIGHT_CONFIRMED' && <p className="muted">Midnight authorization verified</p>}
        <CardanoIntegrity revisionId={record.recordId} anchorStatus={record.integrity.cardano} />
        <pre className="json">{JSON.stringify(record.resource, null, 2)}</pre>
      </details>)}
      {records?.nextCursor && <button className="btn secondary" disabled={action !== null} onClick={() => getRecords(activeRequest, records.nextCursor ?? undefined)}>{action === 'read' ? 'Loading…' : 'Load more records'}</button>}
    </section>}
  </Shell>;
}
