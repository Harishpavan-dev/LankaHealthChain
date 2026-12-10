import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@lhc/database';
import { hex32Pattern, signaturePattern } from '@lhc/shared/midnight-consent';
import { WatchTimeoutError } from '@midnightntwrk/midnight-js-types';
import { midnightSubmissionRetryMs, type ChainScope, type midnightChain } from './midnight-chain.js';

type Job = { id: string; aggregateId: string; eventType: 'MIDNIGHT_GRANT' | 'MIDNIGHT_REVOKE'; payload: unknown; attempts: number };
type Chain = Awaited<ReturnType<typeof midnightChain>>;
type Lane = 'create' | 'grant' | 'revoke';
const fields = {
  create: { id: 'midnightCreateTxId', ref: 'midnightCreateRef', sentAt: 'midnightCreateSentAt', operation: 'createRequest', before: 0, after: 1 },
  grant: { id: 'midnightGrantTxId', ref: 'midnightProofRef', sentAt: 'midnightGrantSentAt', operation: 'grantConsent', before: 1, after: 2 },
  revoke: { id: 'midnightRevokeTxId', ref: 'midnightRevokeRef', sentAt: 'midnightRevokeSentAt', operation: 'revokeConsent', before: 2, after: 3 },
} as const;

async function outcomeMail(tx: Prisma.TransactionClient, requestId: string, kind: string) {
  await tx.outboxEvent.createMany({
    data: ['PATIENT', 'DOCTOR'].map(role => {
      const id = randomUUID();
      return { id, aggregateId: id, eventType: 'CONSENT_EMAIL', payload: { requestId, kind: `${kind}_${role}` } };
    }),
  });
}

export function consentJobs(database: PrismaClient, chain: Chain, address: string) {
  async function settleLane(consentId: string, scope: ChainScope, lane: Lane, signature: string) {
    const step = fields[lane];
    const value = await database.consent.findUniqueOrThrow({ where: { id: consentId } });
    if (value[step.ref]) return true;
    const txId = value[step.id];
    if (!txId) {
      const state = await chain.read(scope);
      if (state.status !== step.before) throw new Error('Unexpected Midnight state before submission');
      await chain.submit(scope, step.operation, signature, async id => {
        await database.consent.update({ where: { id: consentId }, data: { [step.id]: id, [step.sentAt]: new Date() } });
      });
      return false;
    }
    let confirmed: Awaited<ReturnType<Chain['confirmation']>>;
    try { confirmed = await chain.confirmation(txId); }
    catch (error) {
      const sentAt = value[step.sentAt];
      if (!(error instanceof WatchTimeoutError) || !sentAt || Date.now() - sentAt.getTime() < midnightSubmissionRetryMs)
        throw error;
      // Both the transaction TTL and a finality margin have elapsed. Retry only
      // if the finalized ledger still shows the pre-submission state.
      if ((await chain.read(scope)).status !== step.before) throw error;
      await database.consent.update({ where: { id: consentId }, data: { [step.id]: null, [step.sentAt]: null } });
      return false;
    }
    if (!confirmed.ok) {
      // A finalized failure can be retried with freshly read state and the same signed decision.
      await database.consent.update({ where: { id: consentId }, data: { [step.id]: null, [step.sentAt]: null } });
      return false;
    }
    const after = await chain.read(scope);
    if (after.status !== step.after || !hex32Pattern.test(confirmed.hash))
      throw new Error('The finalized transaction did not establish the expected consent state');
    await database.consent.update({ where: { id: consentId }, data: { [step.ref]: confirmed.hash } });
    return true;
  }

  async function finish(job: Job, outcome: 'APPROVED' | 'REVOKED' | 'FAILED' | 'EXPIRED') {
    await database.$transaction(async tx => {
      const current = await tx.consent.findUniqueOrThrow({ where: { id: job.aggregateId } });
      const revoke = job.eventType === 'MIDNIGHT_REVOKE';
      const status = revoke && outcome === 'FAILED' ? 'REVOKE_FAILED' : outcome;
      const changed = await tx.consent.updateMany({
        where: { id: current.id, status: revoke ? 'REVOKING' : 'CONFIRMING' },
        data: { status: outcome === 'APPROVED' ? 'ACTIVE' : status },
      });
      if (changed.count) {
        await tx.accessRequest.update({
          where: { id: current.requestId },
          data: { status },
        });
        await tx.auditEvent.create({ data: {
          patientId: current.patientId, actorSub: 'midnight-worker', requestId: current.requestId, hospitalId: current.hospitalId,
          doctorId: current.doctorId, action: revoke ? 'MIDNIGHT_REVOCATION' : 'MIDNIGHT_GRANT', outcome,
        } });
        await tx.patientNotification.create({ data: { patientId: current.patientId, kind: `CONSENT_${outcome}` } });
        await outcomeMail(tx, current.requestId, outcome === 'EXPIRED' ? 'FAILED' : outcome);
      }
      // Decisions are single-purpose. The durable queue no longer needs their signature after resolution.
      await tx.outboxEvent.update({ where: { id: job.id }, data: {
        ...(outcome === 'FAILED' ? { deadLetteredAt: new Date(), lastErrorCode: 'MIDNIGHT_CONFIRMATION_FAILED' } :
          { publishedAt: new Date(), payload: {} }),
      } });
    });
  }

  async function processJob(job: Job) {
    const value = await database.consent.findUniqueOrThrow({ where: { id: job.aggregateId }, include: { request: true } });
    const revoke = job.eventType === 'MIDNIGHT_REVOKE';
    if (!revoke && value.expiresAt <= new Date()) {
      await finish(job, 'EXPIRED');
      return true;
    }
    const signature = (job.payload as { signature?: string })?.signature;
    if (!value.request.midnightKey || !value.midnightScope || !value.midnightPatientKey || !signature || !signaturePattern.test(signature))
      throw new Error('Midnight decision is incomplete');
    const scope = { address, key: value.request.midnightKey, scope: value.midnightScope,
      patientKey: value.midnightPatientKey, expiry: Math.floor(value.expiresAt.getTime() / 1000) };
    if (!revoke && !await settleLane(value.id, scope, 'create', signature)) return false;
    if (!await settleLane(value.id, scope, revoke ? 'revoke' : 'grant', signature)) return false;
    await finish(job, revoke ? 'REVOKED' : value.expiresAt <= new Date() ? 'EXPIRED' : 'APPROVED');
    return true;
  }

  return async function runConsentJobs() {
    const jobs = await database.$queryRaw<Job[]>`
      WITH ready AS (
        SELECT "id" FROM "OutboxEvent" WHERE "eventType" IN ('MIDNIGHT_GRANT','MIDNIGHT_REVOKE')
          AND "publishedAt" IS NULL AND "deadLetteredAt" IS NULL AND "nextAttemptAt" <= now()
          ORDER BY ("eventType" = 'MIDNIGHT_REVOKE') DESC, "nextAttemptAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED
      ) UPDATE "OutboxEvent" o SET "attempts" = o."attempts" + 1, "nextAttemptAt" = now() + interval '15 minutes'
        FROM ready WHERE o."id" = ready."id" RETURNING o."id", o."aggregateId", o."eventType", o."payload", o."attempts"`;
    for (const job of jobs) {
      try {
        if (await processJob(job)) continue;
      } catch (error) {
        await database.outboxEvent.updateMany({ where: { id: job.id, attempts: job.attempts }, data: {
          lastErrorCode: error instanceof WatchTimeoutError ? 'AWAITING_MIDNIGHT_FINALITY' : 'MIDNIGHT_RETRY_PENDING',
        } });
      }
      if (job.attempts >= 36) {
        await finish(job, 'FAILED');
        continue;
      }
      await database.outboxEvent.updateMany({ where: { id: job.id, attempts: job.attempts }, data: {
        nextAttemptAt: new Date(Date.now() + Math.min(job.attempts * 3000, 30000)),
      } });
    }
  };
}
