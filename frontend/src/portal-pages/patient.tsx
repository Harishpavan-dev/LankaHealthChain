'use client';

import { useEffect, useState } from 'react';
import { Gate, Metric, Shell } from '@/components/portal';
import { api } from '@/lib/auth';
import { signedDecision } from '@/lib/consent-device';
import { resourceLabel, statusLabel } from '@/lib/display-labels';
import { PatientServices } from '@/components/patient-services';
import { Referrals } from '@/components/referrals';
import type { ResultPage } from '@/components/workflow-state';
import { downloadJson } from '@/lib/download';
import { readLabReport } from '@/lib/lab-report';

type AccessRequest = {
  id: string;
  purpose: string;
  requestedTypes: string[];
  decisionDeadlineAt: string;
  requestedDurationMinutes: number;
  doctor: { displayName: string; hospital: { name: string } };
  sourceHospital?: { name: string };
  verificationMode: string;
};
type Consent = { id: string; status: string; expiresAt: string; allowedTypes: string[]; midnightScope?: string; midnightProofRef?: string };
type Timeline = { id: string; resourceType: string; recordVersion: number; anchorStatus: string; createdAt: string; hospital: { name: string } };
type TimelineView = 'latest' | 'all';
type AuditEvent = { id: string; action: string; outcome: string; createdAt: string; hospital?: { name: string } | null; purpose?: string };
type Verification = { cardanoStatus: string; onchainVerified: boolean; reason?: string; explorerUrl?: string | null };

const timelinePath = '/patients/me/timeline/page';

export function App() {
  return <Gate role="Patient"><Dashboard /></Gate>;
}

function Dashboard() {
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [consents, setConsents] = useState<Consent[]>([]);
  const [timeline, setTimeline] = useState<Timeline[]>([]);
  const [timelineView, setTimelineView] = useState<TimelineView>('latest');
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [cursors, setCursors] = useState<Record<'consents' | 'timeline' | 'audit', string | null>>({
    consents: null, timeline: null, audit: null,
  });
  const [recordType, setRecordType] = useState('');
  const [verifications, setVerifications] = useState<Record<string, Verification>>({});
  const [openedRecord, setOpenedRecord] = useState<{ id: string; resource: Record<string, unknown> } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  function replaceTimeline(items: Timeline[]) {
    setTimeline(items);
    setRecordType(previous => items.some(record => record.resourceType === previous) ? previous : '');
    setOpenedRecord(previous => previous && items.some(record => record.id === previous.id) ? previous : null);
  }

  async function refresh(signal?: AbortSignal) {
    setRefreshing(true);
    setError('');
    try {
      const [pending, permissions, records, events] = await Promise.all([
        api<AccessRequest[]>('/patients/me/access-requests', { signal }),
        api<ResultPage<Consent>>('/patients/me/consents/page?limit=25', { signal }),
        api<ResultPage<Timeline>>(`${timelinePath}?limit=25&view=${timelineView}`, { signal }),
        api<ResultPage<AuditEvent>>('/audit/me/page?limit=25', { signal }),
      ]);
      if (signal?.aborted) return;
      setRequests(pending);
      setConsents(permissions.items);
      replaceTimeline(records.items);
      setAudit(events.items);
      setCursors({ consents: permissions.nextCursor, timeline: records.nextCursor, audit: events.nextCursor });
      setLoaded(true);
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (!signal?.aborted) setRefreshing(false);
    }
  }

  async function changeTimelineView(view: TimelineView) {
    setBusy(true);
    setError('');
    try {
      const page = await api<ResultPage<Timeline>>(`${timelinePath}?limit=25&view=${view}`);
      replaceTimeline(page.items);
      setTimelineView(view);
      setCursors(previous => ({ ...previous, timeline: page.nextCursor }));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function more<T>(section: keyof typeof cursors, path: string, append: (items: T[]) => void, filters: Record<string, string> = {}) {
    const cursor = cursors[section];
    if (!cursor) return;
    setBusy(true); setError('');
    try {
      const params = new URLSearchParams({ ...filters, limit: '25', cursor });
      const page = await api<ResultPage<T>>(`${path}?${params}`);
      append(page.items);
      setCursors(previous => ({ ...previous, [section]: page.nextCursor }));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);

  async function post(path: string, message: string, signing?: { id: string; action: 'grant' | 'revoke' }) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const decision = signing && await signedDecision(signing.id, signing.action);
      await api(path, { method: 'POST', body: decision && JSON.stringify(decision) });
      setSuccess(message);
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function verifyAnchor(recordId: string) {
    setBusy(true);
    setError('');
    try {
      const result = await api<Verification>(`/records/${recordId}/verification`);
      setVerifications(previous => ({ ...previous, [recordId]: result }));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const recordTypes = [...new Set(timeline.map(record => record.resourceType))].sort();
  const visibleRecords = recordType ? timeline.filter(record => record.resourceType === recordType) : timeline;
  const hasPendingRequests = requests.length > 0;
  const activeConsents = consents.filter(consent => consent.status === 'ACTIVE' && Date.parse(consent.expiresAt) > Date.now()).length;
  const recordLink = ['medical-records', 'Medical records'] as const;
  const requestLink = ['access-requests', 'Access requests'] as const;

  const requestsPanel = <section className="card patient-panel" aria-labelledby="access-requests">
    <div className="panel-head"><h2 id="access-requests">Pending access requests</h2></div>
    {!hasPendingRequests && <p className="empty">No pending access requests.</p>}
    {requests.map(request => <div className="record" key={request.id}>
      <div>
        <div className="record-title">{request.doctor.displayName} · {request.doctor.hospital.name}</div>
        <div className="record-meta">{statusLabel(request.purpose)} · {request.requestedTypes.map(resourceLabel).join(', ')}</div>
        <div className="record-meta">Approve by {new Date(request.decisionDeadlineAt).toLocaleString()}</div>
        <div className="record-meta">Access duration {request.requestedDurationMinutes} minutes</div>
        {request.sourceHospital && <div className="record-meta">Source hospital {request.sourceHospital.name}</div>}
        {request.verificationMode === 'MIDNIGHT' && <div className="record-meta">Use this browser to approve and revoke access.</div>}
      </div>
      <div className="actions">
        <button className="btn" disabled={busy || refreshing} onClick={() => {
          const sign = request.verificationMode === 'MIDNIGHT';
          void post(`/access-requests/${request.id}/approve`, sign ? 'Approval signed. Waiting for Midnight confirmation.' :
            'Access request approved.', sign ? { id: request.id, action: 'grant' } : undefined);
        }}>Approve</button>
        <button className="btn danger" disabled={busy || refreshing} onClick={() => post(`/access-requests/${request.id}/reject`, 'Access request rejected.')}>Reject</button>
      </div>
    </div>)}
  </section>;

  async function openRecord(id: string) {
    if (openedRecord?.id === id) { setOpenedRecord(null); return; }
    setOpenedRecord(null);
    setBusy(true);
    setError('');
    try {
      const { resource } = await api<{ resource: Record<string, unknown> }>(`/patients/me/records/${id}`);
      setOpenedRecord({ id, resource });
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  function downloadRecord() {
    if (!openedRecord) return;
    downloadJson('record-' + openedRecord.id + '.json', openedRecord.resource, 'application/fhir+json');
  }

  const openedLabReport = openedRecord && readLabReport(openedRecord.resource);

  return <Shell title="Your medical history" subtitle="Review your records and manage who can access them." role="Patient"
    sections={loaded ? [
      ...(hasPendingRequests ? [requestLink, recordLink] : [recordLink, requestLink]),
      ['consents', 'Consents'], ['access-history', 'Access history'],
      ['patient-profile', 'Profile'], ['patient-notifications', 'Notifications'], ['referrals', 'Referrals'],
    ] : []}>
    {error && <p className="notice error" role="alert">{error}</p>}
    {success && <p className="notice" role="status">{success}</p>}
    <div className="section-head">
      <h2>Overview</h2>
      <button className="btn secondary" disabled={busy || refreshing} onClick={() => refresh()}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
    </div>
    {!loaded && refreshing && <p className="card" role="status">Loading your medical history and access controls…</p>}
    {loaded && <>
      <div className="metric-grid">
        <Metric label="Medical record references" value={timeline.length} href="#medical-records" />
        <Metric label="Pending approvals" value={requests.length} href="#access-requests" />
        <Metric label="Active consents" value={activeConsents} href="#consents" />
      </div>
      {hasPendingRequests && requestsPanel}
      <div className="patient-columns">
        <section className="card patient-panel" aria-labelledby="medical-records">
          <div className="panel-head">
            <h2 id="medical-records">Medical record references</h2>
            <div className="panel-filter">
              <label htmlFor="record-versions">Versions</label>
              <select id="record-versions" className="input" value={timelineView} disabled={busy || refreshing}
                onChange={event => changeTimelineView(event.target.value === 'all' ? 'all' : 'latest')}>
                <option value="latest">Latest versions</option>
                <option value="all">All versions</option>
              </select>
            </div>
            {recordTypes.length > 1 && <div className="panel-filter">
              <label htmlFor="record-type">Record type</label>
              <select id="record-type" className="input" value={recordType} onChange={event => setRecordType(event.target.value)}>
                <option value="">All types</option>
                {recordTypes.map(type => <option value={type} key={type}>{resourceLabel(type)}</option>)}
              </select>
            </div>}
          </div>
          {timeline.length === 0 && <p className="empty">No medical record references yet.</p>}
          <p className="sr-only" role="status">{visibleRecords.length} record references shown</p>
          <div>
            {visibleRecords.map(record => {
              const verification = verifications[record.id];
              return <div key={record.id}><div className="record">
                <div>
                  <div className="record-title">{resourceLabel(record.resourceType)}</div>
                  <div className="record-meta">{record.hospital.name} · Version {record.recordVersion} · {new Date(record.createdAt).toLocaleString()}</div>
                </div>
                <div className="actions">
                  <span className="pill" aria-live="polite" data-tone={verification?.onchainVerified ? 'success' : undefined}>
                    {verification
                      ? (verification.onchainVerified ? 'On-chain verified' : `Not verified: ${verification.reason || statusLabel(verification.cardanoStatus)}`)
                      : `Anchor: ${statusLabel(record.anchorStatus)}`}
                  </span>
                  {verification?.explorerUrl && <a className="btn secondary" href={verification.explorerUrl} target="_blank" rel="noreferrer">View transaction ↗</a>}
                  <button className="btn secondary" disabled={busy} onClick={() => verifyAnchor(record.id)}>Verify Cardano</button>
                  <button className="btn secondary" disabled={busy} onClick={() => openRecord(record.id)}>
                    {openedRecord?.id === record.id ? 'Hide record' : 'View record'}
                  </button>
                </div>
              </div>
              {openedRecord?.id === record.id && <div>
                {openedLabReport ? <>
                  <div className="record-detail">
                    <h3 className="record-title [overflow-wrap:anywhere]">{openedLabReport.title || 'Lab report'}</h3>
                    {openedLabReport.status && <p className="record-meta">Status {statusLabel(openedLabReport.status.replaceAll('-', '_'))}</p>}
                    {openedLabReport.conclusion && <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{openedLabReport.conclusion}</p>}
                  </div>
                  <details className="record-detail">
                    <summary>View FHIR JSON</summary>
                    <pre className="json">{JSON.stringify(openedRecord.resource, null, 2)}</pre>
                  </details>
                </> : <pre className="json">{JSON.stringify(openedRecord.resource, null, 2)}</pre>}
                <button className="btn secondary" onClick={downloadRecord}>Download FHIR JSON</button>
              </div>}
              </div>;
            })}
          </div>
          {cursors.timeline && <button className="btn secondary" disabled={busy || refreshing}
            onClick={() => more<Timeline>('timeline', timelinePath, rows => setTimeline(prior => [...prior, ...rows]), { view: timelineView })}>Older records</button>}
        </section>
        <div className="patient-side">
          {!hasPendingRequests && requestsPanel}
          <section className="card patient-panel" aria-labelledby="consents">
            <div className="panel-head"><h2 id="consents">Consents</h2></div>
            {consents.length === 0 && <p className="empty">No previous decisions.</p>}
            {consents.map(consent => {
              const status = consent.status === 'ACTIVE' && Date.parse(consent.expiresAt) <= Date.now() ? 'EXPIRED' : consent.status;
              return <div className="record" key={consent.id}>
                <div>
                  <div className="record-title">{consent.allowedTypes.map(resourceLabel).join(' · ')}</div>
                  <div className="record-meta">Expires {new Date(consent.expiresAt).toLocaleString()}</div>
                </div>
                <div className="actions">
                  <span className="pill" data-tone={status === 'ACTIVE' ? 'success' : undefined}>{statusLabel(status)}</span>
                  {status === 'ACTIVE' && <button className="btn danger" disabled={busy || refreshing} onClick={() => {
                    if (window.confirm('Revoke this record access consent?')) void post(`/consents/${consent.id}/revoke`,
                      consent.midnightScope ? 'Access blocked. Waiting for Midnight revocation confirmation.' : 'Consent revoked.',
                      consent.midnightScope ? { id: consent.id, action: 'revoke' } : undefined);
                  }}>Revoke</button>}
                </div>
              </div>;
            })}
            {cursors.consents && <button className="btn secondary" disabled={busy || refreshing}
              onClick={() => more<Consent>('consents', '/patients/me/consents/page', rows => setConsents(prior => [...prior, ...rows]))}>Older consents</button>}
          </section>
        </div>
      </div>
      <section className="card patient-panel" aria-labelledby="access-history">
        <div className="panel-head"><h2 id="access-history">Access history</h2></div>
        {audit.length === 0 && <p className="empty">No access events yet.</p>}
        {audit.map(event => <div className="record" key={event.id}>
          <div>
            <div className="record-title">{statusLabel(event.action)}</div>
            <div className="record-meta">{[new Date(event.createdAt).toLocaleString(), event.hospital?.name, event.purpose && statusLabel(event.purpose)].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="actions"><span className="pill">{statusLabel(event.outcome)}</span>
            {['RECORD_ACCESS', 'LOCAL_RECORD_READ', 'RECORD_ACCESSED'].includes(event.action) &&
              <button className="btn secondary" disabled={busy} onClick={async () => {
                if (!window.confirm('Report this access for review?')) return;
                setBusy(true); setError(''); setSuccess('');
                try {
                  await api('/patients/me/access-reports', { method: 'POST', body: JSON.stringify({ eventId: event.id }) });
                  setSuccess('Access report received.');
                } catch (error) { setError(String(error)); } finally { setBusy(false); }
              }}>Report access</button>}
          </div>
        </div>)}
        {cursors.audit && <button className="btn secondary" disabled={busy || refreshing}
          onClick={() => more<AuditEvent>('audit', '/audit/me/page', rows => setAudit(prior => [...prior, ...rows]))}>Older access events</button>}
      </section>
    </>}
    <PatientServices />
    <Referrals />
  </Shell>;
}
