'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { statusLabel } from '@/lib/display-labels';
import { TextField } from './onboarding-fields';
import { addPage, pagePath, useWorkflow, type ResultPage } from './workflow-state';

type Profile = { id: string; displayName: string; phoneE164: string | null; email: string | null; addressLine: string | null; updatedAt: string };
type Notification = { id: string; kind: string; createdAt: string; readAt: string | null };

export function PatientServices() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notifications, setNotifications] = useState<ResultPage<Notification> | null>(null);
  const [message, setMessage] = useState('');
  const { pending, error, run } = useWorkflow();

  async function loadNotifications(cursor?: string | null) {
    const page = await api<ResultPage<Notification>>(pagePath('/patients/me/notifications', cursor));
    setNotifications(previous => addPage(previous, page, cursor));
  }

  async function load() {
    await Promise.all([api<Profile>('/patients/me/profile').then(setProfile), loadNotifications()]);
  }
  useEffect(() => { void run(load); }, []);

  return <div className="form-pair">
    <section className="card" aria-labelledby="patient-profile" aria-busy={pending}>
      <h2 id="patient-profile">Your profile</h2>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {!profile && pending && <p role="status">Loading profile…</p>}
      {profile && <>
        <strong>{profile.displayName}</strong>
        <p className="record-meta">Patient UUID {profile.id}</p>
        {profile.email && <p className="record-meta">{profile.email}</p>}
        {profile.phoneE164 && <p className="record-meta">{profile.phoneE164}</p>}
        <form key={profile.updatedAt} onSubmit={event => {
          event.preventDefault();
          const addressLine = String(new FormData(event.currentTarget).get('addressLine') ?? '').trim() || null;
          void run(async () => {
            setProfile(await api<Profile>('/patients/me/profile', {
              method: 'PATCH', body: JSON.stringify({ addressLine, expectedUpdatedAt: profile.updatedAt }),
            }));
            setMessage('Address updated.');
          });
        }}>
          <TextField label="Address" name="addressLine" defaultValue={profile.addressLine ?? ''} maxLength={240} />
          <button className="btn" disabled={pending}>Save address</button>
        </form>
      </>}
    </section>
    <section className="card" aria-labelledby="patient-notifications" aria-busy={pending}>
      <h2 id="patient-notifications">Notifications</h2>
      {notifications?.items.length === 0 && <p className="empty">No notifications.</p>}
      {notifications?.items.map(item => <div key={item.id} className="record">
        <div><strong>{statusLabel(item.kind)}</strong><p className="record-meta">{new Date(item.createdAt).toLocaleString()}</p></div>
        {item.readAt === null && <button className="btn secondary" disabled={pending} onClick={() => run(async () => {
          await api('/patients/me/notifications/' + item.id, { method: 'PATCH' });
          setNotifications(previous => previous ? { ...previous, items: previous.items.map(row =>
            row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row) } : previous);
        })}>Mark read</button>}
      </div>)}
      <div className="actions">
        <button className="btn secondary" disabled={pending} onClick={() => run(load)}>Refresh</button>
        {notifications?.nextCursor && <button className="btn secondary" disabled={pending}
          onClick={() => run(() => loadNotifications(notifications.nextCursor))}>More notifications</button>}
      </div>
    </section>
  </div>;
}
