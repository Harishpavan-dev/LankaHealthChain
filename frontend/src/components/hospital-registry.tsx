'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/auth';
import { formValues, SetupInvitation, TextField, type Invitation } from './onboarding-fields';
import { statusLabel } from '@/lib/display-labels';

type Hospital = {
  id: string; code: string; name: string; active: boolean;
  registrationNumber: string | null; city: string | null; addressLine: string | null;
  email: string | null; phoneE164: string | null;
  operationalStatus: string;
};
type RegistryPage = { items: Hospital[]; nextCursor: string | null };
type HospitalDetail = Hospital & { integration: string; doctorCount: number; doctors: { id: string; displayName: string; verified: boolean }[] };
const actions: Record<string, [string, string][]> = {
  PENDING: [['APPROVED', 'Approve'], ['REJECTED', 'Reject']],
  APPROVED: [['ACTIVE', 'Activate and invite'], ['REJECTED', 'Reject']],
  ACTIVE: [['SUSPENDED', 'Suspend'], ['INACTIVE', 'Deactivate']],
  SUSPENDED: [['ACTIVE', 'Restore'], ['INACTIVE', 'Deactivate']],
  INACTIVE: [['ACTIVE', 'Activate']],
};

function ProfileFields({ hospital }: { hospital?: Hospital }) {
  return <div className="form-grid">
    <TextField label="Hospital name" name="name" required minLength={2} maxLength={120} defaultValue={hospital?.name} />
    <TextField label="Registration number" name="registrationNumber" required={!hospital} maxLength={80} defaultValue={hospital?.registrationNumber ?? ''} />
    <TextField label="Address" name="addressLine" maxLength={240} defaultValue={hospital?.addressLine ?? ''} />
    <TextField label="City" name="city" maxLength={120} defaultValue={hospital?.city ?? ''} />
    <TextField label="Hospital phone" name="phone" type="tel" maxLength={40} defaultValue={hospital?.phoneE164 ?? ''} />
    <TextField label="Hospital email" name="email" type="email" maxLength={254} defaultValue={hospital?.email ?? ''} />
  </div>;
}

export function HospitalRegistry({ onChange }: { onChange: () => Promise<void> }) {
  const [page, setPage] = useState<RegistryPage | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState({ q: '', status: '' });
  const [detail, setDetail] = useState<HospitalDetail | null>(null);

  async function load(cursor?: string, signal?: AbortSignal, options = filter) {
    const query = new URLSearchParams();
    if (cursor) query.set('cursor', cursor);
    if (options.q) query.set('q', options.q);
    if (options.status) query.set('status', options.status);
    const data = await api<RegistryPage>(`/admin/hospitals?${query}`, { signal });
    setPage(previous => cursor && previous ? { ...data, items: [...previous.items, ...data.items] } : data);
  }

  async function run(task: () => Promise<void>, signal?: AbortSignal) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (error) { if (!signal?.aborted) setError(error instanceof Error ? error.message : String(error)); }
    finally { if (!signal?.aborted) setBusy(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    void run(() => load(undefined, controller.signal), controller.signal);
    return () => controller.abort();
  }, []);

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(form);
    void run(async () => {
      const hospital = await api<Hospital>('/admin/hospitals', { method: 'POST', body: JSON.stringify(values) });
      setNotice(`${hospital.name} submitted for approval. Hospital ID ${hospital.id}.`);
      form.reset();
      await Promise.all([load(), onChange()]);
    });
  }

  function transition(hospital: Hospital, status: string, label: string) {
    if (!window.confirm(`${label} ${hospital.name}?`)) return;
    void run(async () => {
      const changed = await api<{ hospital: Hospital; invitation?: Invitation }>(`/admin/hospitals/${hospital.id}/lifecycle`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
      if (changed.invitation) setInvitation(changed.invitation);
      setDetail(null);
      setNotice(`${changed.hospital.name} is now ${statusLabel(status).toLowerCase()}.`);
      await Promise.all([load(), onChange()]);
    });
  }

  function update(id: string, changes: object) {
    void run(async () => {
      const changed = await api<Hospital>(`/admin/hospitals/${id}`, { method: 'PATCH', body: JSON.stringify(changes) });
      setPage(previous => previous ? { ...previous, items: previous.items.map(hospital => hospital.id === id ? changed : hospital) } : previous);
      setEditing(null);
      setNotice('Hospital updated.');
      await onChange();
    });
  }

  return <section aria-labelledby="hospital-directory" aria-busy={busy}>
    <div className="section-head"><h2 id="hospital-directory">Hospital directory</h2></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {invitation && <SetupInvitation key={invitation.setupUrl} invitation={invitation} />}
    <details className="card">
      <summary className="record-title">Register hospital</summary>
      <form onSubmit={register}>
        <p className="muted">Submit the hospital and its administrator contact for network approval. When the hospital is approved and activated, the administrator receives a one-time setup invitation by email.</p>
        <ProfileFields />
        <TextField label="Hospital code (optional)" name="code" minLength={2} maxLength={32} />
        <fieldset className="field"><legend>Hospital administrator</legend>
          <div className="form-grid">
            <TextField label="First name" name="adminFirstName" required maxLength={59} />
            <TextField label="Last name" name="adminLastName" required maxLength={59} />
            <TextField label="Login email" name="adminEmail" type="email" required maxLength={254} />
          </div>
        </fieldset>
        <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Submit hospital for approval'}</button>
      </form>
    </details>
    <div className="card">
      <form onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const options = { q: String(values.get('q') ?? '').trim(), status: String(values.get('status') ?? '') };
        setFilter(options);
        void run(() => load(undefined, undefined, options));
      }}>
        <div className="form-grid">
          <TextField label="Search by name, code or registration" name="q" maxLength={120} />
          <label className="field">Operational status<select className="input" name="status">
            <option value="">All statuses</option>{['PENDING', 'APPROVED', 'REJECTED', 'ACTIVE', 'SUSPENDED', 'INACTIVE'].map(value =>
              <option value={value} key={value}>{statusLabel(value)}</option>)}
          </select></label>
        </div>
        <button className="btn secondary" disabled={busy}>Search registry</button>
      </form>
      {!page && (busy ? <p role="status">Loading hospitals…</p> : <button className="btn secondary" onClick={() => run(() => load())}>Retry directory</button>)}
      {page?.items.length === 0 && <p className="empty">No hospitals have been registered.</p>}
      {page?.items.map(hospital => <article key={hospital.id} className="field">
        <div className="record">
          <div><strong>{hospital.name}</strong><div className="record-meta">{hospital.code} · {statusLabel(hospital.operationalStatus)}</div>
            <div className="record-meta">{hospital.id}</div></div>
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setEditing(editing === hospital.id ? null : hospital.id)}>Edit</button>
            <button className="btn secondary" disabled={busy} onClick={() => run(async () => {
              setDetail(detail?.id === hospital.id ? null : await api<HospitalDetail>(`/admin/hospitals/${hospital.id}`));
            })}>{detail?.id === hospital.id ? 'Hide details' : 'View details'}</button>
            {actions[hospital.operationalStatus]?.map(([status, label]) => <button className="btn secondary" key={status}
              disabled={busy} onClick={() => transition(hospital, status, label)}>{label}</button>)}
            <button className="btn secondary" disabled={busy || !hospital.active} onClick={() => run(async () => {
              setInvitation(await api<Invitation>(`/admin/hospitals/${hospital.id}/admin-invitation`, { method: 'POST' }));
            })}>Replace pending invitation</button>
          </div>
        </div>
        {detail?.id === hospital.id && <div className="field">
          <p>{statusLabel(detail.integration)} · {detail.doctorCount} doctors</p>
          {detail.doctors.map(doctor => <p key={doctor.id} className="record-meta">{doctor.displayName} · {doctor.verified ? 'Verified' : 'Awaiting verification'}</p>)}
        </div>}
        {editing === hospital.id && <form onSubmit={event => {
          event.preventDefault();
          const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim() || null]));
          update(hospital.id, values);
        }}>
          <ProfileFields hospital={hospital} />
          <button className="btn" disabled={busy}>Save hospital</button>
        </form>}
      </article>)}
      {page?.nextCursor && <button className="btn secondary" disabled={busy} onClick={() => run(() => load(page.nextCursor!))}>More hospitals</button>}
    </div>
  </section>;
}
