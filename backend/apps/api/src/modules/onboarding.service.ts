import {
  BadRequestException, ConflictException, ForbiddenException, Injectable,
  NotFoundException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { hospitalCodeFromName, displayNameFromParts } from '@lhc/shared/hospital-registry';
import { normalizePhoneE164 } from '@lhc/shared/phone';
import { createInvitationToken, hashInvitationToken, invitationExpiry } from '@lhc/shared/invitation';
import { validatePassword } from '@lhc/shared/password-policy';
import { configuredHttpBase, requiredConfig } from '@lhc/shared/runtime-config';
import { CoreDbService } from '../database/db.service';
import { KeycloakAdminService } from '../security/keycloak-admin.service';
import type { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import type { ActivateAccountDto, HospitalCreateDto, HospitalUpdateDto } from './onboarding.dto';

type InvitationRole = 'hospital_admin' | 'doctor' | 'patient';
export const provisioningTransaction = { timeout: 35_000 };
export const hospitalProfile = {
  id: true, code: true, name: true, active: true, registrationNumber: true,
  addressLine: true, city: true, phoneE164: true, email: true, createdAt: true,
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
  constructor(private readonly data: CoreDbService, private readonly keycloak: KeycloakAdminService) {}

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

  listHospitals(principal: Principal, cursor?: string) {
    requireRole(principal, 'network_admin');
    return this.data.db.hospital.findMany({
      select: hospitalProfile, orderBy: { id: 'asc' }, take: 51,
      ...(cursor ? { where: { id: { gt: cursor } } } : {}),
    }).then(rows => ({ items: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null }));
  }

  private profile(dto: HospitalUpdateDto) {
    const { name, active, registrationNumber, addressLine, city, email, phone } = dto;
    return {
      name, active, registrationNumber, addressLine, city,
      email: typeof email === 'string' ? email.toLowerCase() : email,
      phoneE164: typeof phone === 'string' ? normalizedPhone(phone) : phone,
    };
  }

  async createHospital(principal: Principal, dto: HospitalCreateDto) {
    requireRole(principal, 'network_admin');
    const name = dto.name;
    if (!name) throw new BadRequestException('Hospital name is required');
    const code = dto.code || hospitalCodeFromName(name);
    const email = dto.adminEmail.toLowerCase();
    try {
      return await this.data.db.$transaction(async tx => {
        const hospital = await tx.hospital.create({
          data: { ...this.profile(dto), code, name, active: dto.active ?? true }, select: hospitalProfile,
        });
        const subject = await this.stage(tx, email, dto.adminFirstName, dto.adminLastName, 'hospital_admin', code);
        await tx.hospitalOperator.create({ data: { authSubject: subject, hospitalId: hospital.id } });
        await tx.administrativeAuditEvent.create({ data: {
          hospitalId: hospital.id, actorSub: principal.sub, action: 'HOSPITAL_REGISTERED',
          targetKind: 'HOSPITAL', targetId: hospital.id, outcome: 'SUCCESS',
        } });
        await lockWorkflow(tx, `invitation:${subject}`);
        const invitation = await this.invite(tx, principal, {
          authSubject: subject, hospitalId: hospital.id, role: 'hospital_admin', email,
        });
        return { ...hospital, administrator: { email, displayName: displayNameFromParts(dto.adminFirstName, dto.adminLastName) }, invitation };
      }, provisioningTransaction);
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Hospital code or registration number already exists');
      throw error;
    }
  }

  async updateHospital(principal: Principal, id: string, dto: HospitalUpdateDto) {
    requireRole(principal, 'network_admin');
    if (!Object.keys(dto).some(key => dto[key as keyof HospitalUpdateDto] !== undefined))
      throw new BadRequestException('Provide a hospital profile or status change');
    try {
      return await this.data.db.$transaction(async tx => {
        const changed = await tx.hospital.updateMany({ where: { id }, data: this.profile(dto) });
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
    return this.data.db.$transaction(async tx => {
      const hospital = await tx.hospital.findUnique({ where: { id: hospitalId }, select: { active: true } });
      if (!hospital?.active) throw new NotFoundException('Active hospital not found');
      const original = await tx.accountInvitation.findFirst({
        where: { hospitalId, role: 'hospital_admin' }, orderBy: { createdAt: 'desc' },
      });
      if (!original?.email || !await tx.hospitalOperator.findFirst({ where: { hospitalId, authSubject: original.authSubject, active: true } }))
        throw new NotFoundException('Hospital administrator invitation not found');
      await lockWorkflow(tx, `invitation:${original.authSubject}`);
      return this.invite(tx, principal, {
        hospitalId, authSubject: original.authSubject, email: original.email, role: 'hospital_admin',
      });
    });
  }
}
