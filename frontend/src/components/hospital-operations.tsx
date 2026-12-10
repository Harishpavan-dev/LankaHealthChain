'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/auth';
import { formValues, TextField } from './onboarding-fields';
import { addPage, pagePath, useWorkflow, type ResultPage } from './workflow-state';

type Department = { id: string; code: string; name: string; active: boolean; _count: { members: number } };
type Registration = { id: string; patient: { id: string; displayName: string; dateOfBirth?: string;
  nationalIdentities: { masked: string }[] } };
type DoctorProfile = { id: string; displayName: string; departmentId?: string | null; specialty?: string | null; licenseNumber?: string | null; licenseReviewedAt?: string | null };

export function HospitalOperations({ prefix }: { prefix: string }) {
  const [departments, setDepartments] = useState<ResultPage<Department> | null>(null);
  const [patients, setPatients] = useState<ResultPage<Registration> | null>(null);
  const [patientId, setPatientId] = useState('');
  const [message, setMessage] = useState('');
  const { pending, error, run } = useWorkflow();

  async function loadDepartments(cursor?: string | null) {
    const page = await api<ResultPage<Department>>(pagePath(prefix + '/departments', cursor));
    setDepartments(previous => addPage(previous, page, cursor));
  }

  async function loadPatients(cursor?: string | null, id = patientId) {
    const params = new URLSearchParams();
    if (id) params.set('patientId', id);
    if (cursor) params.set('cursor', cursor);
    const page = await api<ResultPage<Registration>>(prefix + '/patient-directory?' + params);
    setPatients(previous => addPage(previous, page, cursor));
  }

  useEffect(() => { void run(async () => { await Promise.all([loadDepartments(), loadPatients()]); }); }, [prefix]);
  return <>
    <section className="card" aria-labelledby="departments" aria-busy={pending}>
      <h2 id="departments">Departments</h2>
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      <form onSubmit={event => {
        event.preventDefault(); const form = event.currentTarget;
        const body = JSON.stringify(formValues(form));
        void run(async () => {
          await api(prefix + '/departments', { method: 'POST', body });
          form.reset(); setMessage('Department created.'); await loadDepartments();
        });
      }}>
        <div className="form-grid"><TextField label="Department name" name="name" required minLength={2} maxLength={120} />
          <TextField label="Department code" name="code" required minLength={2} maxLength={32} /></div>
        <button className="btn" disabled={pending}>Create department</button>
      </form>
      {!departments && pending && <p role="status">Loading departments…</p>}
      {departments?.items.length === 0 && <p className="empty">No departments registered.</p>}
      {departments?.items.map(row => <form key={row.id} className="record" onSubmit={event => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name')).trim();
        void run(async () => {
          await api(prefix + '/departments/' + row.id, { method: 'PATCH', body: JSON.stringify({ name }) });
          setMessage('Department updated.'); await loadDepartments();
        });
      }}>
        <div><TextField label={row.code + ' name'} name="name" required minLength={2} maxLength={120} defaultValue={row.name} />
          <p className="record-meta">{row._count.members} memberships · {row.active ? 'Active' : 'Inactive'}</p></div>
        <div className="actions"><button className="btn secondary" disabled={pending}>Save name</button>
          <button type="button" className="btn secondary" disabled={pending} onClick={() => {
            if (!row.active || window.confirm('Deactivate this department?')) void run(async () => {
              await api(prefix + '/departments/' + row.id, { method: 'PATCH', body: JSON.stringify({ active: !row.active }) });
              setMessage('Department status updated.'); await loadDepartments();
            });
          }}>{row.active ? 'Deactivate' : 'Activate'}</button></div>
      </form>)}
      {departments?.nextCursor && <button className="btn secondary" disabled={pending}
        onClick={() => run(() => loadDepartments(departments.nextCursor))}>More departments</button>}
    </section>
    <section className="card" aria-labelledby="hospital-patients" aria-busy={pending}>
      <h2 id="hospital-patients">Hospital patient directory</h2>
      <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const nic = String(new FormData(form).get('nic') ?? '');
        void run(async () => {
          const match = await api<{ patientId: string }>(prefix + '/patients/nic-lookup', {
            method: 'POST', body: JSON.stringify({ nic }),
          });
          form.reset();
          setPatientId(match.patientId);
          await loadPatients(undefined, match.patientId);
        });
      }}><TextField label="Sri Lankan NIC" name="nic" required maxLength={32} autoComplete="off" />
        <button className="btn secondary" disabled={pending}>Find enrolled patient</button></form>
      {patientId && <button type="button" className="btn secondary" disabled={pending}
        onClick={() => { setPatientId(''); void run(() => loadPatients(undefined, '')); }}>Show all enrolled patients</button>}
      {!patients && pending && <p role="status">Loading patients…</p>}
      {patients?.items.length === 0 && <p className="empty">No matching patients at this hospital.</p>}
      {patients?.items.map(({ patient }) => <div className="record" key={patient.id}><div>
        <strong>{patient.displayName}</strong>
        <p className="record-meta">{patient.nationalIdentities.map(entry => entry.masked).join(' · ') || 'NIC verification required'}</p>
        {patient.dateOfBirth && <p className="record-meta">{patient.dateOfBirth.slice(0, 10)}</p>}
        {patient.nationalIdentities.length < 2 && <details>
          <summary>Verify an NIC</summary>
          <form onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = formValues(form);
            delete values.verified;
            void run(async () => {
              await api(`${prefix}/patients/${patient.id}/verify-nic`, {
                method: 'POST', body: JSON.stringify({ ...values, identityVerified: true }),
              });
              form.reset();
              setMessage('NIC verified.');
              await loadPatients();
            });
          }}>
            <TextField label="NIC from identity document" name="nic" required maxLength={32} autoComplete="off" />
            <TextField label="Verified alternate NIC (optional)" name="alternateNic" maxLength={32} autoComplete="off" />
            {!patient.dateOfBirth && <TextField label="Verified date of birth" type="date" name="dateOfBirth" required />}
            <label className="field"><span><input type="checkbox" name="verified" required /> I verified this identity document.</span></label>
            <button className="btn secondary" disabled={pending}>Save verified NIC</button>
          </form>
        </details>}
      </div></div>)}
      {patients?.nextCursor && <button className="btn secondary" disabled={pending}
        onClick={() => run(() => loadPatients(patients.nextCursor))}>More patients</button>}
    </section>
  </>;
}

export function DoctorCredentials({ doctor, prefix, onSave }: { doctor: DoctorProfile; prefix: string; onSave: () => Promise<void> }) {
  const [departments, setDepartments] = useState<ResultPage<Department> | null>(null);
  const { pending, error, run } = useWorkflow();
  async function load(cursor?: string | null) {
    const page = await api<ResultPage<Department>>(pagePath(prefix + '/departments', cursor));
    setDepartments(previous => addPage(previous, page, cursor));
  }
  return <details className="field" onToggle={event => {
    if (event.currentTarget.open && !departments && !pending) void run(() => load());
  }}>
    <summary>Department and credentials</summary>
    {error && <p className="notice error" role="alert">{error}</p>}
    <form onSubmit={event => {
      event.preventDefault();
      const values = formValues(event.currentTarget);
      const details = { ...values, departmentId: values.departmentId || null,
        licenseReviewed: values.licenseReviewed ? true : undefined };
      void run(async () => {
        await api(prefix + '/doctors/' + doctor.id, { method: 'PATCH', body: JSON.stringify(details) });
        await onSave();
      });
    }}>
      <div className="form-grid">
        <label className="field">Department<select className="input" name="departmentId" defaultValue={doctor.departmentId ?? ''} key={departments ? 'loaded' : 'loading'} disabled={!departments}>
          <option value="">Unassigned</option>
          {doctor.departmentId && !departments?.items.some(row => row.id === doctor.departmentId) &&
            <option value={doctor.departmentId}>Current department</option>}
          {departments?.items.map(row => <option key={row.id} value={row.id} disabled={!row.active && row.id !== doctor.departmentId}>{row.name}</option>)}
        </select></label>
        <TextField label="Specialty" name="specialty" defaultValue={doctor.specialty ?? ''} maxLength={120} />
        <TextField label="Medical license reference" name="licenseNumber" defaultValue={doctor.licenseNumber ?? ''} maxLength={80} />
      </div>
      {departments?.nextCursor && <button type="button" className="btn secondary" disabled={pending} onClick={() => run(() => load(departments.nextCursor))}>More department choices</button>}
      <label className="check-label"><input type="checkbox" name="licenseReviewed" /> I verified this reference with the licensing authority.</label>
      {doctor.licenseReviewedAt && <p className="record-meta">Last reviewed {new Date(doctor.licenseReviewedAt).toLocaleDateString()}</p>}
      <button className="btn secondary" disabled={pending || !departments}>Save credentials</button>
    </form>
  </details>;
}
