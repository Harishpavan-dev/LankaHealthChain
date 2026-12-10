#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createPrismaClient } from '../../backend/packages/database/dist/src/client.js';
import { runAnchorPreparationCycle } from '../../backend/apps/worker/dist/anchor-engine.js';

const env = process.env;
function local(name) {
  const url = new URL(env[name]);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`${name} must be loopback`);
  return url.href.replace(/\/$/, '');
}
if (env.LHC_ACCEPT_SYNTHETIC_WRITE !== 'YES' || env.CONSENT_MODE !== 'midnight')
  throw new Error('Enable synthetic writes and Midnight mode on an isolated disposable stack');
if (!new URL(local('DATABASE_URL')).pathname.endsWith('_synthetic'))
  throw new Error('Use a disposable test database named with the _synthetic suffix');
const api = local('LHC_SMOKE_API') + '/api/v1';
const keycloak = local('OIDC_ISSUER');
const mailpit = local('LHC_MIDNIGHT_MAILPIT') + '/api/v1';
const database = createPrismaClient(env.DATABASE_URL);
const north = 'a1111111-1111-4111-8111-111111111111';
const venus = 'a3333333-3333-4333-8333-333333333333';
const jaffna = 'a2222222-2222-4222-8222-222222222222';
const email = 'arun.midnight@example.invalid';
const fixtureNic = '902230000V';
const fixtureNewNic = '199022300000';
const subject = '11111111-1111-4111-8111-111111111111';
const otherSubject = '11222222-2222-4222-8222-222222222222';
const doctorSubject = '22222222-2222-4222-8222-222222222222';
const northernSubject = '22333333-3333-4333-8333-333333333333';
const password = env.LHC_SYNTHETIC_PASSWORD;

async function login(username) {
  const response = await fetch(keycloak + '/protocol/openid-connect/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'password', client_id: 'lhc-test-cli', username, password }),
  });
  assert.equal(response.status, 200, `Disposable test login ${username}`);
  return (await response.json()).access_token;
}
async function request(path, { token, hospital, body, method = body === undefined ? 'GET' : 'POST', status = 200, idempotency } = {}) {
  const response = await fetch(api + path, { method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(hospital ? { 'X-Hospital-Id': hospital } : {}),
      ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal(response.status, status, `${method} ${path}`);
  return response.json();
}

async function mailJson(path) {
  const response = await fetch(mailpit + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, 'Mailpit request');
  return response.json();
}

async function until(read, description, timeout = 120_000) {
  const expires = Date.now() + timeout;
  while (Date.now() < expires) {
    const result = await read();
    if (result) return result;
    await wait(3500);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function main() {
  const [patient, other, doctor, writer] = await Promise.all([
    login('patient'), login('other-patient'), login('doctor'), login('northern-doctor'),
  ]);
  await database.hospital.createMany({ data: [
    { id: north, code: 'northern', name: 'Northern Hospital' },
    { id: venus, code: 'venus', name: 'Venus Hospital' },
    { id: jaffna, code: 'jaffna', name: 'Jaffna Hospital' },
  ], skipDuplicates: true });
  await database.doctor.createMany({ data: [
    { authSubject: doctorSubject, hospitalId: venus, displayName: 'Dr. Anjali', verified: true },
    { authSubject: northernSubject, hospitalId: north, displayName: 'Dr. Kavitha', verified: true },
    { authSubject: northernSubject, hospitalId: jaffna, displayName: 'Dr. Kavitha', verified: true },
  ], skipDuplicates: true });
  await database.patient.upsert({ where: { authSubject: otherSubject }, update: {},
    create: { authSubject: otherSubject, displayName: 'Unrelated synthetic patient' } });
  const existing = await database.patient.findUnique({ where: { authSubject: subject } });
  assert.ok(!existing, 'Use a clean synthetic database for each demonstration');
  const demographics = { nic: fixtureNic, givenName: 'Arun', familyName: 'Midnight',
    dateOfBirth: '1990-08-11', phone: '+94700000000' };
  const registration = await request('/patients', { token: writer, hospital: north, status: 201,
    body: { ...demographics, alternateNic: fixtureNewNic, email, identityVerified: true } });
  const patientId = registration.patientId;
  assert.ok(registration.maskedNic?.startsWith('•'));
  // The disposable realm already contains Arun's verified account.
  await database.patient.update({ where: { id: patientId }, data: { authSubject: subject } });
  for (const hospital of [venus, jaffna]) {
    await request('/patients', { token: hospital === venus ? doctor : writer, hospital, status: 201,
      body: { ...demographics, nic: fixtureNewNic, identityVerified: true, existingPatientId: patientId } });
  }
  await request('/patients', { token: doctor, hospital: venus, status: 409,
    body: { ...demographics, nic: fixtureNewNic, identityVerified: true } });
  const lookup = await request('/patients/nic-lookup', { token: doctor, hospital: venus, body: { nic: fixtureNic }, status: 201 });
  const alias = await request('/patients/nic-lookup', { token: doctor, hospital: venus, body: { nic: fixtureNewNic }, status: 201 });
  assert.equal(lookup.patientId, patientId);
  assert.equal(alias.patientId, patientId);
  await request('/patients/nic-lookup', { token: patient, body: { nic: fixtureNic }, status: 403 });

  const bloodTest = { resourceType: 'Observation', status: 'final', code: { text: 'Synthetic haemoglobin measurement' },
    valueQuantity: { value: 14, unit: 'g/dL' } };
  const northernRecord = await request('/records', { token: writer, hospital: north, status: 201,
    body: { patientId, resource: bloodTest } });
  await request('/records', { token: writer, hospital: jaffna, status: 201, body: { patientId, resource: bloodTest } });
  const batchDirectory = await mkdtemp(join(tmpdir(), 'lhc-midnight-cardano-'));
  assert.ok(await runAnchorPreparationCycle(database, batchDirectory) >= 2);
  assert.ok(await database.recordAnchor.findFirst({ where: { recordIndexId: northernRecord.revisionId } }));
  console.log('PASS Arun registered by NIC, aliases resolve to one patient, and Cardano Merkle preparation produced an anchor');

  async function createRequest() {
    const previous = new Set((await mailJson('/messages')).messages.map(item => item.ID));
    const options = { token: doctor, hospital: venus, status: 201, idempotency: randomUUID(),
      body: { patientId, sourceHospitalId: north, purpose: 'treatment', requestedTypes: ['Observation'], requestedDurationMinutes: 25 } };
    const created = await request('/access-requests', options);
    assert.equal((await request('/access-requests', options)).id, created.id);
    const mail = await until(async () => {
      const { messages } = await mailJson('/messages');
      return messages.find(message => !previous.has(message.ID) &&
        message.Subject === 'Review a LankaHealthChain consent request' && message.To.some(to => to.Address === email));
    }, 'the captured consent email');
    const emailContent = await mailJson('/message/' + mail.ID);
    assert.ok(!emailContent.Text.includes(fixtureNic) && !emailContent.Text.includes('haemoglobin'));
    const token = emailContent.Text.match(/\/consent-review#([A-Za-z0-9_-]{43})/)?.[1];
    assert.ok(token, 'Consent link must put the opaque token in a URL fragment');
    return { id: created.id, link: token };
  }

  const expired = await createRequest();
  await database.consentEmailToken.updateMany({ where: { requestId: expired.id }, data: { expiresAt: new Date(0) } });
  await request('/consent-links/review', { token: patient, body: { token: expired.link }, status: 404 });
  await request(`/access-requests/${expired.id}/reject`, { token: patient, body: { token: expired.link }, status: 409 });
  const denied = await createRequest();
  await request('/consent-links/review', { token: other, body: { token: denied.link }, status: 404 });
  await request(`/access-requests/${denied.id}/approve`, { token: other, body: { token: denied.link }, status: 404 });
  await request(`/access-requests/${denied.id}/reject`, { token: patient, body: { token: denied.link }, status: 201 });
  await request(`/access-requests/${denied.id}/reject`, { token: patient, body: { token: denied.link }, status: 409 });
  await request(`/access-requests/${denied.id}/records`, { token: doctor, hospital: venus, status: 403 });
  console.log('PASS expired links, wrong patient, rejection and single-use replay checks');

  const access = await createRequest();
  const review = await request('/consent-links/review', { token: patient, body: { token: access.link }, status: 201 });
  assert.equal(review.doctorName, 'Dr. Anjali');
  assert.equal(review.hospitalName, 'Venus Hospital');
  assert.equal(review.sourceHospitalName, 'Northern Hospital');
  assert.deepEqual(review.requestedTypes, ['Observation']);
  await request(`/access-requests/${access.id}/records`, { token: doctor, hospital: venus, status: 403 });
  const keys = generateKeyPairSync('ed25519');
  const pub = keys.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const enroll = createHash('sha256').update('lhc:enroll-consent-device:v1\0').update(subject).digest();
  await request('/patients/me/consent-device', { token: patient, status: 201, body: {
    publicKey: pub, signature: sign(null, enroll, keys.privateKey).toString('hex'),
  } });
  const { message, expiresAt } = await request(`/access-requests/${access.id}/grant-challenge`, { token: patient, method: 'POST', status: 201 });
  const signature = sign(null, Buffer.from(message, 'hex'), keys.privateKey).toString('hex');
  await request(`/access-requests/${access.id}/approve`, { token: patient, body: { token: access.link, signature, expiresAt }, status: 201 });
  await request('/consent-links/review', { token: patient, body: { token: access.link }, status: 404 });
  await request(`/access-requests/${access.id}/approve`, { token: patient, body: { token: access.link, signature, expiresAt }, status: 409 });
  const permission = await until(async () => {
    const row = await database.consent.findUnique({ where: { requestId: access.id } });
    if (row?.status === 'FAILED' || row?.status === 'EXPIRED') throw new Error(`Midnight grant ended as ${row.status}`);
    return row?.status === 'ACTIVE' && row;
  }, 'a finalized Midnight grant', 14 * 60_000);
  assert.match(permission.midnightProofRef, /^[a-f0-9]{64}$/);
  const [activePatient, activeDoctor, activeWriter] = await Promise.all([login('patient'), login('doctor'), login('northern-doctor')]);
  const records = await request(`/access-requests/${access.id}/records`, { token: activeDoctor, hospital: venus });
  assert.deepEqual(records.map(record => record.recordId), [northernRecord.revisionId]);
  assert.equal(records[0].consentVerification, 'MIDNIGHT_CONFIRMED');
  assert.equal(records[0].integrity.localHash, 'MATCH');
  await request(`/records/${northernRecord.revisionId}/verification`, { token: activeDoctor, hospital: venus });
  await request(`/access-requests/${access.id}/records`, { token: activeWriter, hospital: jaffna, status: 404 });
  console.log('PASS finalized Midnight scope allowed Northern’s approved category only');
  const revoke = await request(`/consents/${permission.id}/revoke-challenge`, { token: activePatient, method: 'POST', status: 201 });
  await request(`/consents/${permission.id}/revoke`, { token: activePatient, status: 201, body: {
    signature: sign(null, Buffer.from(revoke.message, 'hex'), keys.privateKey).toString('hex'),
  } });
  await request(`/access-requests/${access.id}/records`, { token: activeDoctor, hospital: venus, status: 403 });
  const revoked = await until(async () => {
    const row = await database.consent.findUniqueOrThrow({ where: { id: permission.id } });
    if (row.status === 'REVOKE_FAILED') throw new Error('Midnight revocation failed to confirm');
    return row.status === 'REVOKED' && row;
  }, 'a finalized Midnight revocation', 14 * 60_000);
  await request(`/access-requests/${access.id}/records`, { token: await login('doctor'), hospital: venus, status: 403 });
  console.log(JSON.stringify({ network: env.MIDNIGHT_NETWORK, contract: env.MIDNIGHT_CONTRACT_ADDRESS,
    create: revoked.midnightCreateRef, grant: revoked.midnightProofRef, revoke: revoked.midnightRevokeRef }));
  console.log('PASS signed revocation blocked access before and after ledger confirmation');
}

try { await main(); }
finally { await database.$disconnect(); }
