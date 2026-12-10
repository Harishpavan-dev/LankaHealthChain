import assert from 'node:assert/strict';
import { createDecipheriv, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { test } from 'node:test';
import { keyBytes, maskNic, nicFamily, nicIndex, normalizeNic, sealNic } from '../../backend/packages/shared/src/nic.ts';
import {
  approvalToken, approvalTokenHash, approvalTokenPattern, consentScope, decisionMessage, enrollmentMessage,
  verifyPatientSignature,
} from '../../backend/packages/shared/src/midnight-consent.ts';

test('NIC normalization accepts ASCII old and new formats', () => {
  assert.equal(normalizeNic(' 902230000v '), '902230000V');
  assert.equal(normalizeNic('90 223 0000x'), '902230000X');
  assert.equal(normalizeNic('199022300000'), '199022300000');
  for (const bad of ['902230000Z', '90223000V', '1990/22300000', '９02230000V', '90\n2230000V'])
    assert.throws(() => normalizeNic(bad));
});

test('verified aliases share a uniqueness family while exact lookups are independent', () => {
  const oldNic = '902230000V';
  const newNic = '199022300000';
  const key = randomBytes(32);
  assert.equal(nicFamily(oldNic, '1990'), nicFamily(newNic, '1990'));
  assert.equal(nicFamily('902230000X', '1990'), newNic);
  assert.throws(() => nicFamily(newNic, '1989'));
  assert.notEqual(nicIndex(oldNic, 'verified', key), nicIndex(newNic, 'verified', key));
  assert.notEqual(nicIndex(newNic, 'family', key), nicIndex(newNic, 'verified', key));
  assert.notEqual(nicIndex(newNic, 'verified', key), nicIndex(newNic, 'verified', randomBytes(32)));
  assert.match(maskNic(oldNic), /^•{7}00V$/u);
});

test('stored NIC uses randomized authenticated encryption bound to its patient', () => {
  const key = keyBytes(randomBytes(32).toString('hex'), 'fixture');
  const nic = '199022300000';
  const id = 'synthetic-patient';
  const encrypted = sealNic(nic, id, key);
  assert.notEqual(encrypted, sealNic(nic, id, key));
  assert.ok(!encrypted.includes(nic));
  const [version, iv, tag, ciphertext] = encrypted.split('.');
  assert.equal(version, 'v1');
  const open = patient => {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(`lhc:nic:v1:${patient}`));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString();
  };
  assert.equal(open(id), nic);
  assert.throws(() => open('wrong-patient'));
});

test('mail retries derive the same capability; a resend or a separate secret changes it', () => {
  const key = randomBytes(32);
  const token = approvalToken(key, 'job-1');
  assert.match(token, approvalTokenPattern);
  assert.equal(approvalToken(key, 'job-1'), token);
  assert.notEqual(approvalToken(key, 'job-2'), token);
  assert.notEqual(approvalToken(randomBytes(32), 'job-1'), token);
  assert.match(approvalTokenHash(token), /^[a-f0-9]{64}$/);
  assert.notEqual(approvalTokenHash(token), token);
});

test('patient decisions are bound to the action, contract, request, scope, expiry and key', () => {
  const patient = generateKeyPairSync('ed25519');
  const publicHex = patient.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const address = '11'.repeat(32);
  const key = '22'.repeat(32);
  const request = { nonce: '33'.repeat(32), patientId: 'arun', doctorId: 'anjali', receivingHospitalId: 'venus',
    sourceHospitalId: 'northern', purpose: 'treatment', types: ['Observation', 'DiagnosticReport'], expiresAt: 2_000_000_000 };
  const scope = consentScope(request);
  assert.equal(scope, consentScope({ ...request, types: [...request.types].reverse() }));
  for (const patch of [{ sourceHospitalId: 'jaffna' }, { receivingHospitalId: 'northern' }, { patientId: 'other' },
    { doctorId: 'other' }, { purpose: 'follow-up' }, { types: ['DiagnosticReport'] }, { expiresAt: 2_000_000_001 }]) {
    assert.notEqual(scope, consentScope({ ...request, ...patch }));
  }
  const message = decisionMessage('grant', address, key, scope, request.expiresAt);
  const signature = sign(null, message, patient.privateKey).toString('hex');
  assert.equal(verifyPatientSignature(publicHex, message, signature), true);
  for (const invalid of [enrollmentMessage('arun'), decisionMessage('revoke', address, key, scope, request.expiresAt),
    decisionMessage('grant', address, key, scope, request.expiresAt + 1),
    decisionMessage('grant', 'aa'.repeat(32), key, scope, request.expiresAt),
    decisionMessage('grant', address, 'cc'.repeat(32), scope, request.expiresAt)]) {
    assert.equal(verifyPatientSignature(publicHex, invalid, signature), false);
  }
  assert.equal(verifyPatientSignature('c0'.repeat(32), message, signature), false);
});
