import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { pageResult } from '@lhc/shared/pagination';
import { CoreDbService } from '../database/db.service';
import type { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { AccessService } from './access.service';
import { lockWorkflow } from './onboarding.service';
import type { ReferralCreateDto } from './referrals.controller';
import { referralTransition } from '@lhc/shared/workflow-policy';

const summary = {
  id: true, patientId: true, doctorId: true, category: true, status: true, createdAt: true, updatedAt: true,
  source: { select: { id: true, name: true } }, destination: { select: { id: true, name: true } },
} as const;

@Injectable()
export class ReferralsService {
  constructor(private readonly data: CoreDbService, private readonly access: AccessService) {}

  private visibleAt(doctor: { id: string; hospitalId: string }): Prisma.ReferralWhereInput {
    return { OR: [
      { doctorId: doctor.id, sourceHospitalId: doctor.hospitalId },
      { destinationHospitalId: doctor.hospitalId, status: { in: ['SHARED', 'ACCEPTED', 'CLOSED'] },
        source: { active: true }, patient: { identities: { some: { hospitalId: doctor.hospitalId } } } },
    ] };
  }

  private async list(where: Prisma.ReferralWhereInput, cursor?: string) {
    return pageResult(await this.data.db.referral.findMany({
      where: { ...where, id: cursor ? { gt: cursor } : undefined }, select: summary, orderBy: { id: 'asc' }, take: 26,
    }), 25);
  }

  async doctorList(principal: Principal, cursor?: string) {
    const doctor = await this.access.registeredDoctor(principal);
    const page = await this.list(this.visibleAt(doctor), cursor);
    return { ...page, items: page.items.map(row => ({ ...row, direction: row.doctorId === doctor.id ? 'OUTGOING' : 'INCOMING' })) };
  }

  patientList(principal: Principal, cursor?: string) {
    requireRole(principal, 'patient');
    return this.list({ patient: { authSubject: principal.sub } }, cursor);
  }

  async create(principal: Principal, dto: ReferralCreateDto) {
    const doctor = await this.access.registeredDoctor(principal);
    if (doctor.hospitalId === dto.destinationHospitalId) throw new BadRequestException('Choose a different hospital');
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `referral:${dto.id}`);
      const { id, patientId, destinationHospitalId, category } = dto;
      const existing = await tx.referral.findUnique({ where: { id }, select: summary });
      if (existing) {
        if (existing.doctorId !== doctor.id || existing.patientId !== patientId ||
            existing.destination.id !== destinationHospitalId || existing.category !== category)
          throw new ConflictException('Referral identifier already used');
        return existing;
      }
      const [enrolled, destination] = await Promise.all([
        tx.patientIdentityMap.findUnique({ where: { patientId_hospitalId: { patientId, hospitalId: doctor.hospitalId } } }),
        tx.hospital.findFirst({ where: { id: destinationHospitalId, active: true }, select: { id: true } }),
      ]);
      if (!enrolled || !destination) throw new NotFoundException('Patient enrollment or destination unavailable');
      const row = await tx.referral.create({ data: { id, patientId, destinationHospitalId, category,
        doctorId: doctor.id, sourceHospitalId: doctor.hospitalId }, select: summary });
      await this.auditAndNotify(tx, principal.sub, row, 'REFERRAL_CREATED', doctor.hospitalId);
      return row;
    });
  }

  async doctorDecision(principal: Principal, id: string, decision: string) {
    const doctor = await this.access.registeredDoctor(principal);
    return this.change(principal, id, decision, this.visibleAt(doctor), doctor);
  }

  async patientDecision(principal: Principal, id: string, decision: string) {
    requireRole(principal, 'patient');
    return this.change(principal, id, decision, { patient: { authSubject: principal.sub } });
  }

  private async change(principal: Principal, id: string, decision: string,
    where: Prisma.ReferralWhereInput, doctor?: { id: string; hospitalId: string }) {
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `referral:${id}`);
      const row = await tx.referral.findFirst({ where: { ...where, id }, select: summary });
      if (!row) throw new NotFoundException('Referral not available');
      const actor = !doctor ? 'PATIENT' : doctor.id === row.doctorId ? 'SOURCE' : 'DESTINATION';
      const status = referralTransition(row.status, actor, decision);
      if (!status) throw new ConflictException('This referral change is unavailable');
      const updated = await tx.referral.update({ where: { id }, data: { status }, select: summary });
      await this.auditAndNotify(tx, principal.sub, updated, 'REFERRAL_' + status, doctor?.hospitalId ?? row.source.id);
      return updated;
    });
  }

  private async auditAndNotify(tx: Prisma.TransactionClient, actorSub: string, row: { id: string; patientId: string; status: string },
    action: string, hospitalId: string) {
    await tx.auditEvent.create({ data: { actorSub, hospitalId, patientId: row.patientId, action, outcome: row.status,
      metadata: { referralId: row.id } } });
    await tx.patientNotification.create({ data: { patientId: row.patientId, kind: action } });
  }
}
