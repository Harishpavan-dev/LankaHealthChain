'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { TextField } from './onboarding-fields';
import { useWorkflow } from './workflow-state';

export function NetworkPolicy() {
  const [hours, setHours] = useState<number>();
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useWorkflow();
  async function load() { setHours((await api<{ requestDecisionHours: number }>('/admin/policy')).requestDecisionHours); }
  useEffect(() => { void run(load); }, []);
  return <section className="card" aria-labelledby="network-policy" aria-busy={pending}>
    <h2 id="network-policy">Access request policy</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    {saved && <p role="status">Decision window updated for new access requests.</p>}
    {hours === undefined ? pending ? <p role="status">Loading policy…</p> : <button className="btn secondary" onClick={() => run(load)}>Retry</button>
      : <form onSubmit={event => {
        event.preventDefault();
        const requestDecisionHours = Number(new FormData(event.currentTarget).get('hours'));
        void run(async () => {
          setSaved(false);
          await api('/admin/policy', { method: 'PATCH', body: JSON.stringify({ requestDecisionHours }) });
          setHours(requestDecisionHours);
          setSaved(true);
        });
      }}>
        <TextField label="Patient approval deadline for new requests (hours)" key={hours} name="hours" type="number"
          min={1} max={72} defaultValue={hours} required />
        <button className="btn" disabled={pending}>Save decision window</button>
      </form>}
  </section>;
}
