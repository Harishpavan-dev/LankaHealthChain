import { createHash, randomBytes } from 'node:crypto';

/** Raw invitation tokens are shown once and never persisted. */
export function createInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInvitationToken(token) };
}

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function invitationExpiry(
  ttlMinutes = Number(process.env.ACCOUNT_INVITATION_TTL_MINUTES || 1440),
): Date {
  const ttl = Number.isFinite(ttlMinutes) && ttlMinutes > 0 ? ttlMinutes : 1440;
  return new Date(Date.now() + ttl * 60_000);
}
