import {
  BadRequestException, ConflictException, ForbiddenException, Injectable,
  NotFoundException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { hospitalCodeFromName } from '@lhc/shared/hospital-registry';
import { normalizePhoneE164 } from '@lhc/shared/phone';
import { createInvitationToken, hashInvitationToken, invitationExpiry } from '@lhc/shared/invitation';
import { validatePassword } from '@lhc/shared/password-policy';
import { configuredHttpBase, requiredConfig } from '@lhc/shared/runtime-config';
import { CoreDbService } from '../database/db.service';
import { KeycloakAdminService } from '../security/keycloak-admin.service';
import { InvitationMailerService } from '../security/invitation-mailer.service';
import type { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import type { ActivateAccountDto, HospitalCreateDto, HospitalUpdateDto } from './onboarding.dto';
import { hospitalStatuses, hospitalTransitions, type HospitalStatus } from '@lhc/shared/workflow-policy';

type InvitationRole = 'hospital_admin' | 'doctor' | 'patient';
export const provisioningTransaction = { timeout: 35_000 };
export const hospitalProfile = {
  id: true, code: true, name: true, active: true, registrationNumber: true,
  addressLine: true, city: true, phoneE164: true, email: true, createdAt: true, operationalStatus: true,
} as const;

export async function lockWorkflow(tx: Prisma.TransactionClient, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export function isUniqueConflict(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

export function normalizedPhone(phone: string) {
  try {
    return normalizePhoneE164(phone, process.env.DEFAULT_PHONE_COUNTRY_CODE);
  } catch {
    throw new BadRequestException('Enter a valid phone number with an international calling code');
  }
}

@Injectable()
export class OnboardingService {
  constructor(private readonly data: CoreDbService, private readonly keycloak: KeycloakAdminService,
    private readonly mailer: InvitationMailerService) {}

  async deliverInvitation(invitation: { setupUrl: string; expiresAt: Date }, email: string, name: string,
    role: 'hospital administrator' | 'doctor') {
    const emailSent = await this.mailer.send({ email, name, role, setupUrl: invitation.setupUrl, expiresAt: invitation.expiresAt });
    return { ...invitation, emailSent };
  }

  async stage(tx: Prisma.TransactionClient, email: string, firstName: string, lastName: string, role: InvitationRole, scope: string) {
    await lockWorkflow(tx, `account:${email}`);
    return this.keycloak.stage(email, firstName, lastName, role, scope);
  }

  async invite(tx: Prisma.TransactionClient, principal: Principal, account: {
    authSubject: string; hospitalId: string; role: InvitationRole; email: string;
  }) {
    let url: URL;
    try {
      const base = configuredHttpBase(requiredConfig('WEB_BASE_URL'), 'WEB_BASE_URL', process.env.NODE_ENV === 'production');
      url = new URL('/account-setup', base);
    } catch {
      throw new ServiceUnavailableException('Account setup origin is not configured');
    }
    const now = new Date();
    const existing = await tx.accountInvitation.findFirst({
      where: { authSubject: account.authSubject, usedAt: { not: null } }, select: { id: true },
    });
    if (existing) throw new ConflictException('The account has already been set up');
    await tx.accountInvitation.updateMany({
      where: { authSubject: account.authSubject, usedAt: null, revokedAt: null }, data: { revokedAt: now },
    });
    const { token, tokenHash } = createInvitationToken();
    const expiresAt = invitationExpiry();
    const invitation = await tx.accountInvitation.create({
      data: { ...account, tokenHash, expiresAt, createdBy: principal.sub },
    });
    await tx.administrativeAuditEvent.create({ data: {
      hospitalId: account.hospitalId, actorSub: principal.sub, action: 'ACCOUNT_INVITED',
      targetKind: 'ACCOUNT_INVITATION', targetId: invitation.id, outcome: 'SUCCESS',
    } });
    url.hash = token;
    return { setupUrl: url.href, expiresAt };
  }

  async activate(dto: ActivateAccountDto) {
    const policy = validatePassword(dto.password);
    if (!policy.valid) throw new UnprocessableEntityException(policy.errors);
    return this.data.db.$transaction(async tx => {
      const tokenHash = hashInvitationToken(dto.token);
      const invitation = await tx.accountInvitation.findUnique({ where: { tokenHash } });
      if (!invitation) throw new NotFoundException('Account setup link is invalid or expired');
      await lockWorkflow(tx, `invitation:${invitation.authSubject}`);
      const { id, hospitalId, authSubject, role } = invitation;
      if (!hospitalId) throw new NotFoundException('Account setup link is invalid or expired');
      const hospital = await tx.hospital.findUnique({ where: { id: hospitalId } });
      if (!hospital?.active) throw new ForbiddenException('The hospital assignment is unavailable');
      const member = role === 'hospital_admin'
        ? await tx.hospitalOperator.findFirst({ where: { hospitalId, authSubject, active: true } })
        : role === 'doctor'
          ? await tx.doctor.findFirst({ where: { hospitalId, authSubject } })
          : await tx.patient.findFirst({ where: { authSubject, identities: { some: { hospitalId } } } });
      if (!member) throw new ForbiddenException('The account assignment is unavailable');
      const now = new Date();
      const claimed = await tx.accountInvitation.updateMany({
        where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (!claimed.count) throw new NotFoundException('Account setup link is invalid or expired');
      await this.keycloak.activate(authSubject, dto.password);
      await tx.administrativeAuditEvent.create({ data: {
        hospitalId, actorSub: authSubject, action: 'ACCOUNT_SETUP_COMPLETED',
        targetKind: 'ACCOUNT_INVITATION', targetId: id, outcome: 'SUCCESS',
      } });
      return { role };
    }, provisioningTransaction);
  }

  listHospitals(principal: Principal, cursor?: string, query?: string, status?: string) {
    requireRole(principal, 'network_admin');
    if (query !== undefined && (typeof query !== 'string' || query.length > 120))
      throw new BadRequestException('Invalid hospital search');
    if (status !== undefined && !hospitalStatuses.some(option => option === status))
      throw new BadRequestException('Invalid hospital status');
    const search = query?.trim().replace(/[\\%_]/g, '\\$&');
    return this.data.db.hospital.findMany({
      select: hospitalProfile, orderBy: { id: 'asc' }, take: 51,
      where: { id: cursor ? { gt: cursor } : undefined, operationalStatus: status,
        OR: search ? [
          { name: { contains: search, mode: 'insensitive' } },
          { registrationNumber: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
        ] : undefined },
    }).then(rows => ({ items: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null }));
  }

  async hospitalDetail(principal: Principal, hospitalId: string) {
    requireRole(principal, 'network_admin');
    const hospital = await this.data.db.hospital.findUnique({ where: { id: hospitalId }, select: {
      ...hospitalProfile, baseUrl: true, _count: { select: { doctors: true } },
      doctors: { select: { id: true, displayName: true, active: true, verified: true }, orderBy: { id: 'asc' }, take: 25 },
      onboarding: { select: { hospitalId: true } },
    } });
    if (!hospital) throw new NotFoundException('Hospital not found');
    const { baseUrl, _count, onboarding, ...profile } = hospital;
    return { ...profile, doctorCount: _count.doctors, onboardingManaged: Boolean(onboarding),
      integration: baseUrl ? 'LEGACY_ADAPTER' : 'CORE_STORAGE' };
  }

  async submitHospital(principal: Principal, dto: HospitalCreateDto) {
    requireRole(principal, 'network_admin');
    const name = dto.name;
    if (!name || !dto.registrationNumber) throw new BadRequestException('Hospital name and registration number are required');
    try {
      return await this.data.db.$transaction(async tx => {
        const hospital = await tx.hospital.create({ data: {
          ...this.profile(dto), name, code: dto.code || hospitalCodeFromName(name), active: false, operationalStatus: 'PENDING',
          onboarding: { create: { adminEmail: dto.adminEmail.toLowerCase(), adminFirstName: dto.adminFirstName, adminLastName: dto.adminLastName } },
        }, select: hospitalProfile });
        await tx.administrativeAuditEvent.create({ data: { actorSub: principal.sub, hospitalId: hospital.id,
          action: 'HOSPITAL_APPLICATION_SUBMITTED', targetKind: 'HOSPITAL', targetId: hospital.id, outcome: 'SUCCESS' } });
        return hospital;
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Hospital code or registration number already exists');
      throw error;
    }
  }

  async transitionHospital(principal: Principal, hospitalId: string, status: Exclude<HospitalStatus, 'PENDING'>) {
    requireRole(principal, 'network_admin');
    const result = await this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `hospital-lifecycle:${hospitalId}`);
      const hospital = await tx.hospital.findUnique({ where: { id: hospitalId }, include: { onboarding: true } });
      if (!hospital) throw new NotFoundException('Hospital not found');
      if (hospital.operationalStatus === status) return { hospital: await tx.hospital.findUniqueOrThrow({ where: { id: hospitalId }, select: hospitalProfile }), invitation: undefined, inviteEmail: undefined };
      if (!hospitalTransitions[hospital.operationalStatus as HospitalStatus]?.includes(status)) {
        throw new ConflictException('This hospital status change is unavailable');
      }
      let invitation;
      if (status === 'ACTIVE' && hospital.operationalStatus === 'APPROVED' && hospital.onboarding) {
        const { adminEmail, adminFirstName, adminLastName } = hospital.onboarding;
        const subject = await this.stage(tx, adminEmail, adminFirstName, adminLastName, 'hospital_admin', hospital.code);
        await tx.hospitalOperator.create({ data: { hospitalId, authSubject: subject } });
        await lockWorkflow(tx, `invitation:${subject}`);
        invitation = await this.invite(tx, principal, { authSubject: subject, hospitalId, role: 'hospital_admin', email: adminEmail });
      }
      const updated = await tx.hospital.update({ where: { id: hospitalId }, data: {
        active: status === 'ACTIVE', operationalStatus: status,
      }, select: hospitalProfile });
      await tx.administrativeAuditEvent.create({ data: { actorSub: principal.sub, hospitalId,
        action: `HOSPITAL_STATUS_${status}`, targetKind: 'HOSPITAL', targetId: hospitalId, outcome: 'SUCCESS' } });
      return { hospital: updated, invitation, inviteEmail: hospital.onboarding ? {
        email: hospital.onboarding.adminEmail,
        name: `${hospital.onboarding.adminFirstName} ${hospital.onboarding.adminLastName}`,
      } : undefined };
    }, provisioningTransaction);
    if (result.invitation && result.inviteEmail) {
      const { inviteEmail, ...response } = result;
      return { ...response, invitation: await this.deliverInvitation(result.invitation, inviteEmail.email, inviteEmail.name, 'hospital administrator') };
    }
    return { hospital: result.hospital };
  }

  private profile(dto: HospitalUpdateDto) {
    const { name, active, registrationNumber, addressLine, city, email, phone } = dto;
    return {
      name, active, registrationNumber: typeof registrationNumber === 'string' ? registrationNumber.toUpperCase() : registrationNumber, addressLine, city,
      email: typeof email === 'string' ? email.toLowerCase() : email,
      phoneE164: typeof phone === 'string' ? normalizedPhone(phone) : phone,
    };
  }

  async updateHospital(principal: Principal, id: string, dto: HospitalUpdateDto) {
    requireRole(principal, 'network_admin');
    if (!Object.keys(dto).some(key => dto[key as keyof HospitalUpdateDto] !== undefined))
      throw new BadRequestException('Provide a hospital profile or status change');
    try {
      return await this.data.db.$transaction(async tx => {
        await lockWorkflow(tx, `hospital-lifecycle:${id}`);
        const application = await tx.hospitalApplication.findUnique({ where: { hospitalId: id }, select: { hospitalId: true } });
        if (application && dto.active !== undefined)
          throw new ConflictException('Use the hospital lifecycle workflow to change this status');
        if (application && dto.registrationNumber === null)
          throw new BadRequestException('A registered institution requires a registration number');
        const changed = await tx.hospital.updateMany({ where: { id }, data: {
          ...this.profile(dto), operationalStatus: dto.active === undefined ? undefined : dto.active ? 'ACTIVE' : 'INACTIVE',
        } });
        if (!changed.count) throw new NotFoundException('Hospital not found');
        await tx.administrativeAuditEvent.create({ data: {
          hospitalId: id, actorSub: principal.sub, targetKind: 'HOSPITAL', targetId: id, outcome: 'SUCCESS',
          action: dto.active === undefined ? 'HOSPITAL_UPDATED' : dto.active ? 'HOSPITAL_ACTIVATED' : 'HOSPITAL_DEACTIVATED',
        } });
        return tx.hospital.findUniqueOrThrow({ where: { id }, select: hospitalProfile });
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Hospital registration number already exists');
      throw error;
    }
  }

  async reissueHospitalAdmin(principal: Principal, hospitalId: string) {
    requireRole(principal, 'network_admin');
    const result = await this.data.db.$transaction(async tx => {
      const hospital = await tx.hospital.findUnique({ where: { id: hospitalId }, select: { active: true, name: true } });
      if (!hospital?.active) throw new NotFoundException('Active hospital not found');
      const original = await tx.accountInvitation.findFirst({
        where: { hospitalId, role: 'hospital_admin' }, orderBy: { createdAt: 'desc' },
      });
      if (!original?.email || !await tx.hospitalOperator.findFirst({ where: { hospitalId, authSubject: original.authSubject, active: true } }))
        throw new NotFoundException('Hospital administrator invitation not found');
      await lockWorkflow(tx, `invitation:${original.authSubject}`);
      const invitation = await this.invite(tx, principal, {
        hospitalId, authSubject: original.authSubject, email: original.email, role: 'hospital_admin',
      });
      return { invitation, email: original.email, name: hospital.name };
    });
    return this.deliverInvitation(result.invitation, result.email, result.name, 'hospital administrator');
  }
}
