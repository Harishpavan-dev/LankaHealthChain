'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/auth';
import { formValues, SetupInvitation, TextField, type Invitation } from './onboarding-fields';

type Hospital = {
  id: string; code: string; name: string; active: boolean;
  registrationNumber: string | null; city: string | null; addressLine: string | null;
  email: string | null; phoneE164: string | null;
};
type RegistryPage = { items: Hospital[]; nextCursor: string | null };

function ProfileFields({ hospital }: { hospital?: Hospital }) {
  return <div className="form-grid">
    <TextField label="Hospital name" name="name" required minLength={2} maxLength={120} defaultValue={hospital?.name} />
    <TextField label="Registration number" name="registrationNumber" maxLength={80} defaultValue={hospital?.registrationNumber ?? ''} />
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

  async function load(cursor?: string, signal?: AbortSignal) {
    const data = await api<RegistryPage>(`/admin/hospitals${cursor ? `?cursor=${cursor}` : ''}`, { signal });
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
      const hospital = await api<Hospital & { invitation: Invitation }>('/admin/hospitals', { method: 'POST', body: JSON.stringify(values) });
      setInvitation(hospital.invitation);
      setNotice(`${hospital.name} registered. Hospital ID ${hospital.id}.`);
      form.reset();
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
        <ProfileFields />
        <TextField label="Hospital code (optional)" name="code" minLength={2} maxLength={32} />
        <fieldset className="field"><legend>Hospital administrator</legend>
          <div className="form-grid">
            <TextField label="First name" name="adminFirstName" required maxLength={59} />
            <TextField label="Last name" name="adminLastName" required maxLength={59} />
            <TextField label="Login email" name="adminEmail" type="email" required maxLength={254} />
          </div>
        </fieldset>
        <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Register and create invitation'}</button>
      </form>
    </details>
    <div className="card">
      {!page && (busy ? <p role="status">Loading hospitals…</p> : <button className="btn secondary" onClick={() => run(() => load())}>Retry directory</button>)}
      {page?.items.length === 0 && <p className="empty">No hospitals have been registered.</p>}
      {page?.items.map(hospital => <article key={hospital.id} className="field">
        <div className="record">
          <div><strong>{hospital.name}</strong><div className="record-meta">{hospital.code} · {hospital.active ? 'Active' : 'Inactive'}</div>
            <div className="record-meta">{hospital.id}</div></div>
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setEditing(editing === hospital.id ? null : hospital.id)}>Edit</button>
            <button className="btn secondary" disabled={busy} onClick={() => update(hospital.id, { active: !hospital.active })}>{hospital.active ? 'Deactivate' : 'Activate'}</button>
            <button className="btn secondary" disabled={busy || !hospital.active} onClick={() => run(async () => {
              setInvitation(await api<Invitation>(`/admin/hospitals/${hospital.id}/admin-invitation`, { method: 'POST' }));
            })}>Replace pending invitation</button>
          </div>
        </div>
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
