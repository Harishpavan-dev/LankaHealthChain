import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException, type OnApplicationBootstrap, type OnModuleDestroy,
} from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { recoverAnchorManifest } from '@lhc/shared/anchor-recovery';
import {
  CARDANO_HASH, preprodClient, preprodConfig, PreprodProviderError, readPreprodAnchor, verifyAnchorProof,
} from '@lhc/shared/cardano-verification';
import type { InclusionProof } from '@lhc/shared/merkle';
import { pageResult, parsePageLimit } from '@lhc/shared/pagination';
import { CoreDbService } from '../database/db.service';
import type { Principal } from '../security/jwt.guard';
import { attachLaceWitness, buildAnchorTransaction, walletInputs } from './cardano-transaction';

const DRAFT_SLOTS = 600;
const POLL_MS = 10_000;
const LEASE_MS = 120_000;
const CONFIRMED_RECHECK_MS = 3_600_000;
const draftFields = { unsignedTx: null, draftOwner: null, inputRef: null, paymentKeyHash: null };
const publicFields = {
  root: true, txHash: true, recordCount: true, status: true, errorCode: true, createdAt: true,
  submittedAt: true, confirmedAt: true, confirmationBlock: true, checkedAt: true,
} as const;
type Batch = Prisma.CardanoBatchGetPayload<{ select: typeof publicFields }>;
type StoredBatch = Prisma.CardanoBatchGetPayload<Record<string, never>>;

function explorerLink(hash?: string | null) {
  return hash && CARDANO_HASH.test(hash) ? `https://preprod.cardanoscan.io/transaction/${hash}` : null;
}

function publicBatch(batch: Batch) {
  return { ...batch, id: batch.root, explorerUrl: explorerLink(batch.txHash) };
}

@Injectable()
export class CardanoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly config = preprodConfig();
  private readonly logger = new Logger(CardanoService.name);
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private stopped = false;

  constructor(private readonly data: CoreDbService) {}

  onApplicationBootstrap() { if (this.config.provider) this.schedule(0); }
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.poll().catch(() => this.logger.error('Unable to reconcile Cardano Preprod batches'))
        .finally(() => this.schedule(POLL_MS));
    }, delay);
    this.timer.unref();
  }

  private provider() {
    if (!this.config.provider) throw new ServiceUnavailableException('Cardano Preprod provider is unavailable');
    return preprodClient(this.config.provider);
  }

  private requireOperator(principal: Principal) {
    if (!this.config.operators.has(principal.sub) ||
        !principal.roles.some(role => role === 'network_admin' || role === 'cardano_operator'))
      throw new ForbiddenException('Cardano anchoring operator authorization required');
  }

  async list(principal: Principal, limitInput?: string, cursor?: string) {
    if (!principal.roles.includes('network_admin')) this.requireOperator(principal);
    let limit: number;
    try { limit = parsePageLimit(limitInput); } catch { throw new BadRequestException('Invalid batch page limit'); }
    if (cursor !== undefined && !CARDANO_HASH.test(cursor)) throw new BadRequestException('Invalid batch cursor');
    const db = this.data.db;
    const items = await db.cardanoBatch.findMany({ orderBy: [{ createdAt: 'desc' }, { root: 'desc' }],
      ...(cursor ? { cursor: { root: cursor }, skip: 1 } : {}), take: limit + 1, select: publicFields });
    return { ...pageResult(items.map(publicBatch), limit), providerConfigured: Boolean(this.config.provider),
      canSubmit: this.config.operators.has(principal.sub) && Boolean(this.config.provider) };
  }

  async prepare(principal: Principal, root: string, utxos: string[]) {
    this.requireOperator(principal);
    const provider = this.provider();
    const db = this.data.db;
    const batch = await db.cardanoBatch.findUnique({ where: { root } });
    if (!batch) throw new NotFoundException('Cardano batch not found');
    if (batch.status !== 'PENDING' && !(batch.status === 'FAILED' && batch.errorCode === 'TRANSACTION_EXPIRED'))
      throw new ConflictException('This batch already has a Cardano submission');

    const tip = await provider.tip();
    if (batch.unsignedTx && batch.expiresSlot !== null && batch.expiresSlot > tip.slot) {
      if (batch.draftOwner !== principal.sub) throw new ConflictException('Another operator is signing this batch');
      return { unsignedTx: batch.unsignedTx, expiresSlot: batch.expiresSlot };
    }
    if (batch.unsignedTx) await db.cardanoBatch.updateMany({
      where: { root, status: 'PENDING', unsignedTx: batch.unsignedTx, expiresSlot: { lte: tip.slot } }, data: draftFields,
    });

    let inputs: ReturnType<typeof walletInputs>;
    try { inputs = walletInputs(utxos); } catch { throw new BadRequestException('Lace supplied invalid wallet inputs'); }
    if (!inputs.length) throw new BadRequestException('Lace needs an ADA-only Preprod UTxO of at least 2 tADA');
    await this.validManifest(root, batch.recordCount);
    const params = await provider.feeParameters();

    for (const input of inputs.slice(0, 8)) {
      await db.cardanoBatch.updateMany({ where: { inputRef: input.ref, status: 'PENDING', expiresSlot: { lte: tip.slot } }, data: draftFields });
      if (await db.cardanoBatch.findUnique({ where: { inputRef: input.ref }, select: { root: true } })) continue;
      if (!await provider.hasFundingInput(input)) continue;
      const draft = buildAnchorTransaction(input, root, batch.recordCount, tip.slot + DRAFT_SLOTS, params);
      try {
        await db.$transaction(async tx => {
          const saved = await tx.cardanoBatch.updateMany({
            where: { root, status: batch.status, txHash: batch.txHash, unsignedTx: null },
            data: { status: 'PENDING', txHash: null, errorCode: null, attempts: 0, checkedAt: null, submittedAt: null,
              expiresSlot: draft.expiresSlot, unsignedTx: draft.unsignedTx, draftOwner: principal.sub,
              inputRef: input.ref, paymentKeyHash: input.paymentKeyHash },
          });
          if (!saved.count) throw new ConflictException('This batch changed. Refresh before signing.');
          if (batch.status === 'FAILED') await this.syncRecordAnchors(tx, root, 'PENDING', null);
        });
        return { unsignedTx: draft.unsignedTx, expiresSlot: draft.expiresSlot };
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2002') throw error;
      }
    }
    throw new ConflictException('No unreserved Lace funding input was found on Preprod. Check the wallet network and balance.');
  }

  async submit(principal: Principal, root: string, witness: string) {
    this.requireOperator(principal);
    const provider = this.provider();
    const db = this.data.db;
    const batch = await db.cardanoBatch.findUnique({ where: { root } });
    if (!batch) throw new NotFoundException('Cardano batch not found');
    if (batch.status === 'SUBMITTED' || batch.status === 'CONFIRMED') return publicBatch(this.selectPublic(batch));
    if (batch.draftOwner !== principal.sub || !batch.unsignedTx || !batch.paymentKeyHash || batch.expiresSlot === null)
      throw new ConflictException('Prepare this batch with your Lace wallet first');
    if ((await provider.tip()).slot >= batch.expiresSlot) throw new ConflictException('Draft expired. Prepare and sign again.');

    let signed: Awaited<ReturnType<typeof attachLaceWitness>>;
    try { signed = await attachLaceWitness(batch.unsignedTx, witness, batch.paymentKeyHash); }
    catch { throw new BadRequestException('Lace signature does not match the prepared transaction'); }

    return db.$transaction(async tx => {
      const saved = await tx.cardanoBatch.updateMany({ where: { root, status: 'PENDING', unsignedTx: batch.unsignedTx, draftOwner: principal.sub },
        data: { status: 'SUBMITTED', txHash: signed.transactionHash, signedTx: signed.signedTx, nextCheckAt: new Date(),
          unsignedTx: null, draftOwner: null, paymentKeyHash: null } });
      const latest = await tx.cardanoBatch.findUniqueOrThrow({ where: { root }, select: publicFields });
      if (!saved.count) {
        if (latest.txHash === signed.transactionHash) return publicBatch(latest);
        throw new ConflictException('This batch changed. Refresh before signing.');
      }
      await this.syncRecordAnchors(tx, root, 'SUBMITTED', signed.transactionHash);
      await tx.administrativeAuditEvent.create({ data: { actorSub: principal.sub, action: 'CARDANO_SUBMISSION_AUTHORIZED',
        targetKind: 'CARDANO_BATCH', targetId: root, outcome: 'SUCCESS' } });
      return publicBatch(latest);
    });
  }

  private selectPublic(batch: StoredBatch): Batch {
    const { root, txHash, recordCount, status, errorCode, createdAt, submittedAt, confirmedAt, confirmationBlock, checkedAt } = batch;
    return { root, txHash, recordCount, status, errorCode, createdAt, submittedAt, confirmedAt, confirmationBlock, checkedAt };
  }

  private async validManifest(root: string, count: number) {
    const anchors = await this.data.db.recordAnchor.findMany({ where: { batchId: root }, take: count + 1,
      select: { inclusionProof: true, record: { select: { integrityCommitment: true } } } });
    try {
      if (anchors.length !== count) throw new Error('Incomplete batch');
      return recoverAnchorManifest(root, anchors.map(({ inclusionProof, record }) => ({ inclusionProof, ...record }))).manifest;
    } catch { throw new ConflictException('Cardano batch proofs are incomplete or invalid'); }
  }

  private async syncRecordAnchors(tx: Prisma.TransactionClient, root: string, status: string, txHash: string | null) {
    await tx.recordAnchor.updateMany({ where: { batchId: root }, data: { status, cardanoTxHash: txHash } });
    await tx.$executeRaw`
      UPDATE "MedicalRecordIndex" r SET "anchorStatus" = state.status
      FROM (SELECT a."recordIndexId", CASE WHEN bool_or(a.status = 'CONFIRMED') THEN 'CONFIRMED'
           WHEN bool_or(a.status = 'SUBMITTED') THEN 'SUBMITTED' WHEN bool_or(a.status = 'PENDING') THEN 'PENDING'
           ELSE 'FAILED' END AS status
           FROM "RecordAnchor" a WHERE EXISTS (SELECT 1 FROM "RecordAnchor" target
             WHERE target."recordIndexId" = a."recordIndexId" AND target."batchId" = ${root}) GROUP BY a."recordIndexId") state
      WHERE r.id = state."recordIndexId" AND r."anchorStatus" IS DISTINCT FROM state.status`;
  }

  private async poll() {
    const db = this.data.db;
    const now = new Date();
    const candidates = await db.cardanoBatch.findMany({ where: { status: { in: ['SUBMITTED', 'CONFIRMED'] }, nextCheckAt: { lte: now } },
      orderBy: { nextCheckAt: 'asc' }, take: 5, select: { root: true, nextCheckAt: true } });
    await Promise.allSettled(candidates.map(async ({ root, nextCheckAt }) => {
      const lease = new Date(now.getTime() + LEASE_MS);
      const claimed = await db.cardanoBatch.updateMany({ where: { root, nextCheckAt }, data: { nextCheckAt: lease } });
      if (!claimed.count) return;
      const batch = await db.cardanoBatch.findUniqueOrThrow({ where: { root } });
      try { await this.reconcile(batch, lease); }
      catch {
        await this.finish(batch, lease, batch.status, 'PROVIDER_UNAVAILABLE', { attempts: { increment: 1 } });
      }
    })).then(outcomes => {
      if (outcomes.some(result => result.status === 'rejected')) this.logger.warn('Cardano batch reconciliation will resume after its lease');
    });
  }

  private async reconcile(batch: StoredBatch, lease: Date) {
    const provider = this.provider();
    const { txHash, root, recordCount, expiresSlot, signedTx } = batch;
    if (!txHash) return this.finish(batch, lease, 'FAILED', 'TRANSACTION_HASH_MISSING');
    const result = await readPreprodAnchor(provider, txHash, root, recordCount);
    if (result.status === 'CONFIRMED') {
      if (batch.status !== 'CONFIRMED') {
        try { await this.validManifest(root, recordCount); }
        catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          return this.finish(batch, lease, 'FAILED', 'INVALID_BATCH_PROOFS');
        }
      }
      return this.finish(batch, lease, 'CONFIRMED', null, { confirmedAt: batch.confirmedAt ?? new Date(),
        confirmationBlock: result.block, submittedAt: batch.submittedAt ?? new Date(), inputRef: null, attempts: 0 });
    }
    if (result.status === 'MISMATCH') return this.finish(batch, lease, 'FAILED', 'ONCHAIN_METADATA_MISMATCH');
    if (result.status === 'SHALLOW') return this.finish(batch, lease, 'SUBMITTED', null, { submittedAt: batch.submittedAt ?? new Date(), attempts: 0 });

    if (!signedTx || expiresSlot === null) return this.finish(batch, lease, 'SUBMITTED', 'AWAITING_CHAIN_INDEX');
    const { slot } = await provider.tip();
    if (slot >= expiresSlot + 120) return this.finish(batch, lease, 'FAILED', 'TRANSACTION_EXPIRED');
    if (slot >= expiresSlot) return this.finish(batch, lease, 'SUBMITTED', 'AWAITING_CHAIN_INDEX');
    if (batch.submittedAt && Date.now() - batch.submittedAt.getTime() < 120_000)
      return this.finish(batch, lease, 'SUBMITTED', null);
    try { await provider.submit(signedTx, txHash); }
    catch (error) {
      if (!(error instanceof PreprodProviderError)) throw error;
      return this.finish(batch, lease, 'SUBMITTED', error.status === 400 ? 'SUBMISSION_REJECTED' : 'SUBMISSION_UNCERTAIN',
        { attempts: { increment: 1 } });
    }
    return this.finish(batch, lease, 'SUBMITTED', null, { submittedAt: batch.submittedAt ?? new Date(), attempts: 0 });
  }

  private async finish(batch: StoredBatch, lease: Date, status: string, errorCode: string | null,
    fields: Prisma.CardanoBatchUpdateManyMutationInput = {}) {
    const now = new Date();
    const delay = errorCode ? Math.min(600_000, 20_000 * 2 ** Math.min(batch.attempts, 5))
      : status === 'CONFIRMED' ? CONFIRMED_RECHECK_MS : 25_000;
    await this.data.db.$transaction(async tx => {
      const updated = await tx.cardanoBatch.updateMany({ where: { root: batch.root, nextCheckAt: lease },
        data: { status, errorCode, checkedAt: now, nextCheckAt: new Date(now.getTime() + delay),
          ...(status !== 'CONFIRMED' ? { confirmedAt: null, confirmationBlock: null } : {}),
          ...(status === 'FAILED' ? { ...draftFields, signedTx: null } : {}), ...fields } });
      if (updated.count && status !== batch.status) await this.syncRecordAnchors(tx, batch.root, status, batch.txHash);
    });
    if (status !== batch.status || errorCode !== batch.errorCode)
      this.logger.log(`Preprod batch ${batch.root} ${status}${errorCode ? ` (${errorCode})` : ''}`);
  }

  async verifyRecord(recordId: string, commitment: string, anchor?: { batchId: string | null; inclusionProof: unknown }) {
    const root = anchor?.batchId;
    const batch = root ? await this.data.db.cardanoBatch.findUnique({ where: { root }, select: publicFields }) : null;
    const evidence = { recordId, cardanoStatus: batch?.status ?? 'PENDING', onchainVerified: false,
      batchId: root ?? null, merkleRoot: root ?? null, txHash: batch?.txHash ?? null, explorerUrl: explorerLink(batch?.txHash),
      reason: batch?.errorCode ?? undefined };
    if (!batch?.txHash || batch.status !== 'CONFIRMED') return { ...evidence, integrity: 'LOCAL_COMMITMENT_ONLY' };
    if (!this.config.provider) return { ...evidence, cardanoStatus: 'UNVERIFIED', reason: 'Preprod provider not configured' };
    try {
      const chain = await readPreprodAnchor(this.provider(), batch.txHash, batch.root, batch.recordCount);
      if (chain.status === 'MISSING' || chain.status === 'SHALLOW')
        return { ...evidence, cardanoStatus: 'SUBMITTED', reason: 'Awaiting on-chain confirmation' };
      const valid = chain.status === 'CONFIRMED' && verifyAnchorProof(chain.metadata,
        anchor?.inclusionProof as InclusionProof, batch.recordCount, commitment);
      return { ...evidence, cardanoStatus: valid ? 'CONFIRMED' : 'VERIFICATION_FAILED', onchainVerified: valid,
        reason: valid ? undefined : 'On-chain metadata or inclusion proof did not match' };
    } catch { return { ...evidence, cardanoStatus: 'UNVERIFIED', reason: 'Preprod verification is temporarily unavailable' }; }
  }
}
