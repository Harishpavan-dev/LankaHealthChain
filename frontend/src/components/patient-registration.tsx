'use client';

import { useState, type FormEvent } from 'react';
import { api } from '@/lib/auth';
import { formValues, SetupInvitation, TextField, type Invitation } from './onboarding-fields';

type SearchResult = { status: 'NO_MATCH' | 'MATCH' | 'REVIEW'; existingPatientId?: string; reviewKey?: string; reasons: string[] };
type Registered = { patientId: string; displayName: string; maskedNic?: string };

export function PatientRegistration({ prefix = '/patients', onSelect }: { prefix?: string; onSelect?: (patient: Registered) => void }) {
  const [search, setSearch] = useState<{ input: Record<string, string>; result: SearchResult } | null>(null);
  const [patient, setPatient] = useState<Registered | null>(null);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = formValues(event.currentTarget);
    setSearch(null);
    setPatient(null);
    setInvitation(null);
    void run(async () => {
      const result = await api<SearchResult>(`${prefix}/search`, { method: 'POST', body: JSON.stringify(input) });
      setSearch({ input, result });
    });
  }

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!search) return;
    const { input, result } = search;
    const values = formValues(event.currentTarget);
    delete values.confirmed;
    void run(async () => {
      const registered = await api<Registered>(prefix, { method: 'POST', body: JSON.stringify({
        ...input, ...values, identityVerified: true, existingPatientId: result.existingPatientId, reviewKey: result.reviewKey,
      }) });
      setPatient(registered);
      setSearch(null);
      onSelect?.(registered);
    });
  }

  return <section className="card" aria-labelledby="patient-registration" aria-busy={busy}>
    <h2 id="patient-registration">Find or register a patient</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    <form onSubmit={check} onChange={() => setSearch(null)}>
      <div className="form-grid">
        <TextField label="Sri Lankan NIC" name="nic" required maxLength={32} />
        <TextField label="Given name" name="givenName" required maxLength={120} />
        <TextField label="Family name" name="familyName" required maxLength={120} />
        <TextField label="Date of birth" name="dateOfBirth" required type="date" />
        <TextField label="Phone" name="phone" required type="tel" maxLength={40} />
      </div>
      <button className="btn secondary" disabled={busy}>{busy ? 'Working…' : 'Search patient registry'}</button>
    </form>
    {search && <form onSubmit={register} className="field">
      {search.result.status === 'MATCH' && <p>Registry match found. Verify the identity before enrolling the patient.</p>}
      {search.result.status === 'NO_MATCH' && <p>No matching patient was found.</p>}
      {search.result.status === 'REVIEW' && <p>Potential duplicate. {search.result.reasons.join(', ')}.</p>}
      {search.result.status === 'REVIEW' && !search.result.reviewKey ? <p>Confirm the details and ask the registry team to resolve the match.</p> : <>
        {!search.result.existingPatientId && <div className="form-grid">
          <TextField label="Registered email for portal access" name="email" type="email" maxLength={254} />
          <TextField label="Address" name="addressLine" maxLength={240} />
          <label className="field">Gender<select className="input" name="gender">
            <option value="">Unspecified</option><option value="female">Female</option><option value="male">Male</option>
            <option value="other">Other</option><option value="unknown">Unknown</option>
          </select></label>
        </div>}
        <TextField label="Verified alternate NIC (optional)" name="alternateNic" maxLength={32} />
        {search.result.reviewKey && <label className="field">Reason for separate registration
          <select className="input" name="distinctReason" required>
            <option value="">Choose a reason</option><option value="SHARED_CONTACT">Shared contact number</option>
            <option value="DIFFERENT_VERIFIED_IDENTITY">Verified a different identity</option>
          </select>
        </label>}
        <label className="field"><span><input type="checkbox" name="confirmed" required /> I verified the patient’s identity.</span></label>
        <button className="btn" disabled={busy}>{search.result.existingPatientId ? 'Enroll existing patient here' : 'Register patient'}</button>
      </>}
    </form>}
    {patient && <div className="field">
      <p className="notice" role="status">{patient.displayName} {patient.maskedNic} enrolled.</p>
      <button type="button" className="btn secondary" disabled={busy} onClick={() => run(async () => {
        setInvitation(await api<Invitation>(`${prefix}/${patient.patientId}/portal-invitation`, { method: 'POST' }));
      })}>{invitation ? 'Replace pending portal invitation' : 'Create patient portal invitation'}</button>
      {invitation && <SetupInvitation key={invitation.setupUrl} invitation={invitation} />}
    </div>}
  </section>;
}
