import { createTransport } from 'nodemailer';
import type { PrismaClient } from '@lhc/database';
import { approvalToken, approvalTokenHash, emailTokenTtlMs } from '@lhc/shared/midnight-consent';
import { keyBytes } from '@lhc/shared/nic';
import { configuredHttpBase, requiredConfig } from '@lhc/shared/runtime-config';

type Job = { id: string; payload: unknown; attempts: number };
type MailKind = 'REVIEW' | 'REJECTED_PATIENT' | 'REJECTED_DOCTOR' | 'APPROVED_PATIENT' | 'APPROVED_DOCTOR' |
  'REVOKED_PATIENT' | 'REVOKED_DOCTOR' | 'FAILED_PATIENT' | 'FAILED_DOCTOR';
const mailKinds = ['REVIEW', 'REJECTED_PATIENT', 'REJECTED_DOCTOR', 'APPROVED_PATIENT', 'APPROVED_DOCTOR',
  'REVOKED_PATIENT', 'REVOKED_DOCTOR', 'FAILED_PATIENT', 'FAILED_DOCTOR'];

function payload(input: unknown): { requestId: string; kind: MailKind; generation?: number } {
  if (typeof input !== 'object' || !input) throw new Error('Invalid email job');
  const { requestId, kind, generation } = input as Record<string, unknown>;
  if (typeof requestId !== 'string' || typeof kind !== 'string' || !mailKinds.includes(kind))
    throw new Error('Invalid email job');
  return { requestId, kind: kind as MailKind, generation: typeof generation === 'number' ? generation : undefined };
}

class UnverifiedRecipient extends Error {}

export function consentMailer(database: PrismaClient) {
  const production = process.env.NODE_ENV === 'production';
  const origin = configuredHttpBase(requiredConfig('CONSENT_APPROVAL_ORIGIN'), 'CONSENT_APPROVAL_ORIGIN', production);
  const secret = keyBytes(process.env.CONSENT_EMAIL_TOKEN_KEY, 'CONSENT_EMAIL_TOKEN_KEY');
  const from = requiredConfig('SMTP_FROM');
  const host = requiredConfig('SMTP_HOST');
  const port = Number(process.env.SMTP_PORT || 465);
  const username = process.env.SMTP_USERNAME;
  const password = process.env.SMTP_PASSWORD;
  const localTest = !production && process.env.SMTP_LOCAL_TEST === 'true' &&
    ['localhost', '127.0.0.1', 'consent-mail-test'].includes(host);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || (!localTest && (!username || !password)))
    throw new Error('Configure authenticated SMTP with TLS');
  const secure = process.env.SMTP_IMPLICIT_TLS === 'true' || [465, 2465].includes(port);
  const transport = createTransport({
    host, port, secure, requireTLS: !secure && !localTest, ignoreTLS: localTest,
    auth: username && password ? { user: username, pass: password } : undefined,
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });

  const issuer = configuredHttpBase(requiredConfig('CONSENT_KEYCLOAK_ISSUER'), 'CONSENT_KEYCLOAK_ISSUER', false, true);
  const match = /^(.*)\/realms\/([^/]+)\/?$/.exec(issuer.pathname);
  if (!match) throw new Error('CONSENT_KEYCLOAK_ISSUER must identify a Keycloak realm');
  const usersUrl = new URL(`${match[1]}/admin/realms/${match[2]}/users/`, issuer);
  const clientId = requiredConfig('CONSENT_KEYCLOAK_CLIENT_ID');
  const clientSecret = requiredConfig('CONSENT_KEYCLOAK_CLIENT_SECRET');
  const requestOptions = { redirect: 'error', signal: AbortSignal.timeout(5000) } as const;

  async function verifiedEmail(subject: string | null, expected: string | null, requireMatch: boolean) {
    if (!subject || (requireMatch && !expected)) throw new UnverifiedRecipient();
    const login = await fetch(new URL(issuer.pathname.replace(/\/$/, '') + '/protocol/openid-connect/token', issuer), {
      ...requestOptions, signal: AbortSignal.timeout(5000), method: 'POST',
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
    });
    if (!login.ok) throw new Error('Keycloak verifier login failed');
    const { access_token } = await login.json() as { access_token?: string };
    if (!access_token) throw new Error('Keycloak verifier token unavailable');
    const account = await fetch(new URL(encodeURIComponent(subject), usersUrl), {
      ...requestOptions, signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${access_token}` },
    });
    if (account.status === 404) throw new UnverifiedRecipient();
    if (!account.ok) throw new Error('Keycloak verification request failed');
    const { id, enabled, emailVerified, email } = await account.json() as {
      id: string; enabled: boolean; emailVerified: boolean; email?: string;
    };
    if (id !== subject || !enabled || !emailVerified || !email || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ||
        (expected && email.toLowerCase() !== expected.toLowerCase())) throw new UnverifiedRecipient();
    return email;
  }

  async function deliver(job: Job) {
    const { requestId, kind, generation } = payload(job.payload);
    const review = kind === 'REVIEW';
    const request = await database.accessRequest.findUniqueOrThrow({
      where: { id: requestId }, include: { patient: true, doctor: true },
    });
    if (review && (request.status !== 'PENDING' || request.emailCount !== generation ||
        request.decisionDeadlineAt <= new Date())) return;
    const doctor = kind.endsWith('_DOCTOR');
    const recipient = doctor ? request.doctor : request.patient;
    const to = await verifiedEmail(recipient.authSubject, recipient.email, !doctor);
    let subject = 'LankaHealthChain consent update';
    const decision = kind.split('_')[0].toLowerCase();
    let content = decision === 'failed' ?
      'A consent decision could not be confirmed. Sign in to your LankaHealthChain workspace to see the current status.' :
      `A consent request was ${decision}. Sign in to your LankaHealthChain workspace to see the current status.`;
    if (review) {
      const token = approvalToken(secret, job.id);
      const expiresAt = new Date(Math.min(Date.now() + emailTokenTtlMs, request.decisionDeadlineAt.getTime()));
      const current = await database.$transaction(async tx => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "AccessRequest" WHERE "id" = ${requestId}::uuid AND "emailCount" = ${generation}
            AND "status" = 'PENDING' AND "decisionDeadlineAt" > now() FOR UPDATE`;
        if (!locked.length) return null;
        return tx.consentEmailToken.upsert({
          where: { deliveryId: job.id }, update: {},
          create: { deliveryId: job.id, requestId, tokenHash: approvalTokenHash(token), expiresAt },
        });
      });
      if (!current || current.usedAt) return;
      if (current.expiresAt <= new Date()) throw new UnverifiedRecipient();
      const url = new URL('/consent-review', origin);
      url.hash = token;
      subject = 'Review a LankaHealthChain consent request';
      content = `Sign in to review a new consent request. This link expires in at most 20 minutes.\n\n${url.href}`;
    }
    await transport.sendMail({
      from, to: { name: '', address: to }, subject, text: content, messageId: `<${job.id}@${origin.hostname}>`,
    });
  }

  return async function runConsentEmailCycle() {
    const jobs = await database.$queryRaw<Job[]>`
      WITH ready AS (
        SELECT "id" FROM "OutboxEvent" WHERE "eventType" = 'CONSENT_EMAIL'
          AND "publishedAt" IS NULL AND "deadLetteredAt" IS NULL AND "nextAttemptAt" <= now()
          ORDER BY "nextAttemptAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED
      ) UPDATE "OutboxEvent" o SET "attempts" = o."attempts" + 1, "nextAttemptAt" = now() + interval '2 minutes'
        FROM ready WHERE o."id" = ready."id" RETURNING o."id", o."payload", o."attempts"`;
    for (const job of jobs) {
      let errorCode: string | null = null;
      try { await deliver(job); }
      catch (error) { errorCode = error instanceof UnverifiedRecipient ? 'UNVERIFIED_OR_EXPIRED' : 'DELIVERY_FAILED'; }
      const terminal = errorCode === 'UNVERIFIED_OR_EXPIRED' || job.attempts >= 4;
      const now = new Date();
      await database.$transaction(async tx => {
        const changed = await tx.outboxEvent.updateMany({ where: { id: job.id, attempts: job.attempts },
          data: {
            publishedAt: !errorCode ? now : undefined, deadLetteredAt: errorCode && terminal ? now : undefined,
            lastErrorCode: errorCode, nextAttemptAt: new Date(now.getTime() + Math.min(job.attempts * 30_000, 180_000)),
          } });
        const email = payload(job.payload);
        if (changed.count && email.kind === 'REVIEW') await tx.accessRequest.updateMany({
          where: { id: email.requestId, emailCount: email.generation, status: 'PENDING' },
          data: { emailStatus: !errorCode ? 'SENT' : terminal ? 'DELIVERY_FAILED' : 'RETRYING' },
        });
      });
    }
  };
}
