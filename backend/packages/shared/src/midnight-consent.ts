import { createHash, createHmac, createPublicKey, verify } from 'node:crypto';
import { canonicalJson } from './crypto.ts';

export const approvalTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const hex32Pattern = /^[a-f0-9]{64}$/;
export const signaturePattern = /^[a-f0-9]{128}$/;
export const emailTokenTtlMs = 20 * 60_000;
export const resendCooldownMs = 2 * 60_000;
export const maxConsentEmails = 4;
export const decisionWindowSeconds = 120;

export function approvalToken(secret: Buffer, deliveryId: string): string {
  return createHmac('sha256', secret).update('lhc:consent-email:v1\0').update(deliveryId).digest('base64url');
}

export function approvalTokenHash(token: string): string {
  return createHash('sha256').update('lhc:consent-email-token:v1\0').update(token).digest('hex');
}

export function consentScope(scope: {
  nonce: string; patientId: string; doctorId: string; receivingHospitalId: string;
  sourceHospitalId: string; purpose: string; types: string[]; expiresAt: number;
}): string {
  return createHash('sha256').update('lhc:record-access-scope:v1\0')
    .update(canonicalJson({ ...scope, types: [...scope.types].sort() })).digest('hex');
}

export function decisionMessage(action: 'grant' | 'revoke', address: string, key: string, scope: string, expiry: number): Buffer {
  const tag = Buffer.alloc(32);
  tag.write(`lhc:${action}:v1`);
  const expiresAt = Buffer.alloc(32);
  expiresAt.writeBigUInt64LE(BigInt(expiry));
  return createHash('sha256').update(tag).update(Buffer.from(address, 'hex')).update(Buffer.from(key, 'hex'))
    .update(Buffer.from(scope, 'hex')).update(expiresAt).digest();
}

export function enrollmentMessage(subject: string): Buffer {
  return createHash('sha256').update('lhc:enroll-consent-device:v1\0').update(subject).digest();
}

export function verifyPatientSignature(publicKey: string, message: Buffer, signature: string): boolean {
  if (!hex32Pattern.test(publicKey) || !signaturePattern.test(signature)) return false;
  // Ed25519 DER SubjectPublicKeyInfo wrapping a 32-byte RFC 8032 key.
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKey, 'hex')]);
  try { return verify(null, message, createPublicKey({ key: der, format: 'der', type: 'spki' }), Buffer.from(signature, 'hex')); }
  catch { return false; }
}
