import { randomBytes, randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { isRequestPendingAndLive } from '@lhc/shared/approval-policy';
import { isDoctorOperational } from '@lhc/shared/doctor-policy';
import {
  approvalTokenHash, consentScope, decisionMessage, decisionWindowSeconds, enrollmentMessage,
  hex32Pattern, maxConsentEmails, resendCooldownMs, verifyPatientSignature,
} from '@lhc/shared/midnight-consent';
import { CoreDbService } from '../database/db.service';
import type { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import type { ConsentDecisionDto, ConsentDeviceDto } from './access.dto';

const requestDetails = {
  doctor: { select: { id: true, displayName: true, active: true, verified: true, hospitalId: true,
    hospital: { select: { id: true, name: true, active: true } } } },
  sourceHospital: { select: { name: true, active: true } },
} satisfies Prisma.AccessRequestInclude;

type ScopeRows = {
  scopeNonce: string | null; midnightKey: string | null; sourceHospitalId: string | null;
  patientId: string; doctorId: string; purpose: string; requestedTypes: string[];
};

function requestScope(request: ScopeRows, hospitalId: string, expiresAt: number) {
  if (!request.midnightKey || !request.scopeNonce || !request.sourceHospitalId)
    throw new ConflictException('This request needs to be reissued with a source hospital');
  return consentScope({
    nonce: request.scopeNonce, patientId: request.patientId, doctorId: request.doctorId,
    receivingHospitalId: hospitalId, sourceHospitalId: request.sourceHospitalId,
    purpose: request.purpose, types: request.requestedTypes, expiresAt,
  });
}

export function midnightEnabled() { return process.env.CONSENT_MODE === 'midnight'; }

function contractAddress(): string {
  const address = process.env.MIDNIGHT_CONTRACT_ADDRESS;
  if (!address || !hex32Pattern.test(address)) throw new ServiceUnavailableException('Midnight contract is unavailable');
  return address;
}

@Injectable()
export class MidnightConsentService {
  constructor(private readonly data: CoreDbService) {}

  newRequest() {
    return midnightEnabled() ? {
      midnightKey: randomBytes(32).toString('hex'),
      scopeNonce: randomBytes(32).toString('hex'),
      emailCount: 1, emailQueuedAt: new Date(), emailStatus: 'QUEUED',
    } : {};
  }

  async enqueueEmail(tx: Prisma.TransactionClient, requestId: string, kind: string, generation?: number) {
    const id = randomUUID();
    await tx.outboxEvent.create({
      data: { id, aggregateId: id, eventType: 'CONSENT_EMAIL', payload: { requestId, kind, ...(generation === undefined ? {} : { generation }) } },
    });
  }

  async resend(doctorId: string, requestId: string) {
    if (!midnightEnabled()) throw new ConflictException('Approval email is unavailable');
    const now = new Date();
    return this.data.db.$transaction(async tx => {
      const result = await tx.accessRequest.updateMany({
        where: { id: requestId, doctorId, midnightKey: { not: null }, status: 'PENDING',
          decisionDeadlineAt: { gt: now }, emailCount: { lt: maxConsentEmails },
          emailQueuedAt: { lt: new Date(now.getTime() - resendCooldownMs) } },
        data: { emailCount: { increment: 1 }, emailQueuedAt: now, emailStatus: 'QUEUED' },
      });
      if (!result.count) throw new ConflictException('Approval email cannot be resent yet or the request is closed');
      await tx.consentEmailToken.updateMany({ where: { requestId, usedAt: null }, data: { usedAt: now } });
      const request = await tx.accessRequest.findUniqueOrThrow({ where: { id: requestId }, select: { emailCount: true } });
      await this.enqueueEmail(tx, requestId, 'REVIEW', request.emailCount);
      return { status: 'QUEUED' };
    });
  }

  private async patient(principal: Principal) {
    requireRole(principal, 'patient');
    const patient = await this.data.db.patient.findUnique({ where: { authSubject: principal.sub },
      select: { id: true, email: true, consentPublicKey: true } });
    if (!patient) throw new NotFoundException('Patient profile not enrolled');
    return patient;
  }

  async enrollDevice(principal: Principal, dto: ConsentDeviceDto) {
    contractAddress();
    const patient = await this.patient(principal);
    if (!patient.email || principal.verifiedEmail !== patient.email.toLowerCase())
      throw new ForbiddenException('Verify your registered email in Keycloak before enrolling this device');
    if (!verifyPatientSignature(dto.publicKey, enrollmentMessage(principal.sub), dto.signature))
      throw new ForbiddenException('Device signature is invalid');
    return this.data.db.$transaction(async tx => {
      const updated = await tx.patient.updateMany({
        where: { id: patient.id, consentPublicKey: null }, data: { consentPublicKey: dto.publicKey },
      });
      if (updated.count) {
        await tx.auditEvent.create({ data: {
          patientId: patient.id, actorSub: principal.sub, action: 'CONSENT_DEVICE_ENROLLED', outcome: 'SUCCESS',
        } });
      } else {
        const existing = await tx.patient.findUniqueOrThrow({ where: { id: patient.id }, select: { consentPublicKey: true } });
        if (existing.consentPublicKey !== dto.publicKey)
          throw new ConflictException('Use the browser originally enrolled for consent');
      }
      return { enrolled: true };
    });
  }

  async review(principal: Principal, token: string) {
    const patient = await this.patient(principal);
    const link = await this.data.db.consentEmailToken.findFirst({
      where: { tokenHash: approvalTokenHash(token), usedAt: null, expiresAt: { gt: new Date() },
        request: { patientId: patient.id, status: 'PENDING', decisionDeadlineAt: { gt: new Date() } } },
      include: { request: { include: requestDetails } },
    });
    if (!link) throw new NotFoundException('Approval link is invalid or has expired');
    const { request } = link;
    return {
      id: request.id, doctorName: request.doctor.displayName, hospitalName: request.doctor.hospital.name,
      sourceHospitalName: request.sourceHospital?.name, purpose: request.purpose, requestedTypes: request.requestedTypes,
      requestedDurationMinutes: request.requestedDurationMinutes, decisionDeadlineAt: request.decisionDeadlineAt,
      emailLinkExpiresAt: link.expiresAt,
    };
  }

  async challenge(principal: Principal, id: string, action: 'grant' | 'revoke') {
    const patient = await this.patient(principal);
    if (action === 'revoke') {
      const consent = await this.data.db.consent.findFirst({ where: { id, patientId: patient.id, status: 'ACTIVE' },
        include: { request: true } });
      if (!consent?.midnightPatientKey || !consent.midnightScope || !consent.request.midnightKey)
        throw new NotFoundException('Active Midnight consent not found');
      const expiry = Math.floor(consent.expiresAt.getTime() / 1000);
      return { expiresAt: expiry, message: decisionMessage(action, contractAddress(), consent.request.midnightKey,
        consent.midnightScope, expiry).toString('hex') };
    }
    const request = await this.data.db.accessRequest.findFirst({
      where: { id, patientId: patient.id }, include: requestDetails,
    });
    if (!request || !isRequestPendingAndLive(request) || !request.midnightKey)
      throw new NotFoundException('Pending consent request not found');
    const expiry = Math.floor(Date.now() / 1000) + request.requestedDurationMinutes * 60;
    const scope = requestScope(request, request.doctor.hospitalId, expiry);
    return { expiresAt: expiry, message: decisionMessage(action, contractAddress(), request.midnightKey, scope, expiry).toString('hex') };
  }

  async consumeToken(tx: Prisma.TransactionClient, requestId: string, token: string | undefined, now: Date) {
    if (token !== undefined) {
      const consumed = await tx.consentEmailToken.updateMany({ where: {
        requestId, tokenHash: approvalTokenHash(token), usedAt: null, expiresAt: { gt: now },
      }, data: { usedAt: now } });
      if (!consumed.count) throw new ConflictException('Approval link is invalid or has expired');
    }
    await tx.consentEmailToken.updateMany({ where: { requestId, usedAt: null }, data: { usedAt: now } });
  }

  async approve(principal: Principal, requestId: string, dto: ConsentDecisionDto) {
    const patient = await this.patient(principal);
    return this.data.db.$transaction(async tx => {
      const request = await tx.accessRequest.findFirst({ where: { id: requestId, patientId: patient.id }, include: requestDetails });
      if (!request || !request.midnightKey) throw new NotFoundException('Midnight request not found');
      const now = new Date();
      if (!isRequestPendingAndLive(request, now)) throw new ConflictException('Access request is no longer active');
      if (!isDoctorOperational(request.doctor, request.doctor.hospital) || !request.sourceHospital?.active)
        throw new ForbiddenException('The requesting doctor or a hospital is no longer authorized');
      const expiry = dto.expiresAt;
      const latest = Math.floor(now.getTime() / 1000) + request.requestedDurationMinutes * 60;
      if (!expiry || expiry <= Math.floor(now.getTime() / 1000) || expiry < latest - decisionWindowSeconds || expiry > latest)
        throw new ConflictException('Approval signing window expired. Review the request again');
      const scope = requestScope(request, request.doctor.hospitalId, expiry);
      const publicKey = patient.consentPublicKey;
      if (!publicKey || !dto.signature ||
          !verifyPatientSignature(publicKey, decisionMessage('grant', contractAddress(), request.midnightKey, scope, expiry), dto.signature))
        throw new ForbiddenException('Approve from your enrolled consent device');
      const changed = await tx.accessRequest.updateMany({ where: {
        id: requestId, status: 'PENDING', decisionDeadlineAt: { gt: now },
        sourceHospital: { active: true }, doctor: { active: true, verified: true, hospital: { active: true } },
      }, data: { status: 'CONFIRMING' } });
      if (!changed.count) throw new ConflictException('Access request is no longer active');
      await this.consumeToken(tx, requestId, dto.token, now);
      const consent = await tx.consent.create({ data: {
        requestId, patientId: patient.id, doctorId: request.doctorId, hospitalId: request.doctor.hospitalId,
        purpose: request.purpose, allowedTypes: request.requestedTypes, status: 'CONFIRMING', expiresAt: new Date(expiry * 1000),
        midnightScope: scope, midnightPatientKey: publicKey,
      } });
      await tx.outboxEvent.create({ data: { eventType: 'MIDNIGHT_GRANT', aggregateId: consent.id, payload: { signature: dto.signature } } });
      await tx.auditEvent.create({ data: {
        patientId: patient.id, actorSub: principal.sub, requestId, hospitalId: consent.hospitalId,
        doctorId: consent.doctorId, action: 'CONSENT_DECISION_SIGNED', outcome: 'CONFIRMING',
      } });
      return { status: 'CONFIRMING' };
    });
  }

  async revoke(principal: Principal, id: string, dto: ConsentDecisionDto) {
    const patient = await this.patient(principal);
    return this.data.db.$transaction(async tx => {
      const consent = await tx.consent.findFirst({ where: { id, patientId: patient.id }, include: { request: true } });
      if (!consent?.midnightPatientKey || !consent.midnightScope || !consent.request.midnightKey)
        throw new NotFoundException('Midnight consent not found');
      const expiry = Math.floor(consent.expiresAt.getTime() / 1000);
      if (!dto.signature || !verifyPatientSignature(consent.midnightPatientKey,
        decisionMessage('revoke', contractAddress(), consent.request.midnightKey, consent.midnightScope, expiry), dto.signature))
        throw new ForbiddenException('Revoke from your enrolled consent device');
      const now = new Date();
      const changed = await tx.consent.updateMany({ where: { id, status: 'ACTIVE' },
        data: { status: 'REVOKING', revokedAt: now } });
      if (!changed.count) throw new ConflictException('Consent is no longer active');
      await tx.accessRequest.update({ where: { id: consent.requestId }, data: { status: 'REVOKING' } });
      await tx.outboxEvent.create({ data: { eventType: 'MIDNIGHT_REVOKE', aggregateId: id, payload: { signature: dto.signature } } });
      await tx.auditEvent.create({ data: {
        patientId: patient.id, actorSub: principal.sub, requestId: consent.requestId, hospitalId: consent.hospitalId,
        doctorId: consent.doctorId, action: 'CONSENT_REVOCATION_SIGNED', outcome: 'REVOKING',
      } });
      return { status: 'REVOKING' };
    });
  }

  async verifyGrant(request: ScopeRows, consent: {
    hospitalId: string; expiresAt: Date; midnightScope: string | null; midnightPatientKey: string | null;
    midnightProofRef: string | null;
  }) {
    const expiry = Math.floor(consent.expiresAt.getTime() / 1000);
    if (!consent.midnightProofRef || !request.midnightKey || !consent.midnightPatientKey ||
        !request.sourceHospitalId || consent.midnightScope !== requestScope(request, consent.hospitalId, expiry))
      throw new ForbiddenException('Midnight consent does not cover this request');
    let verified: boolean;
    try {
      const origin = process.env.MIDNIGHT_VERIFIER_URL;
      const token = process.env.MIDNIGHT_VERIFIER_TOKEN;
      if (!origin || !token || !hex32Pattern.test(token)) throw new Error('Verifier configuration is unavailable');
      const response = await fetch(new URL('/verify-consent', origin), {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: contractAddress(), key: request.midnightKey, scope: consent.midnightScope,
          patientKey: consent.midnightPatientKey, expiry }),
      });
      if (!response.ok) throw new Error('Verifier request failed');
      verified = (await response.json() as { verified?: boolean }).verified === true;
    } catch {
      throw new ServiceUnavailableException('Midnight authorization cannot be verified');
    }
    if (!verified) throw new ForbiddenException('Midnight authorization is inactive or outside its approved scope');
  }
}
