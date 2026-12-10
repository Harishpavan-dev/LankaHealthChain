import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@lhc/database';
import { canonicalHash } from '@lhc/shared/crypto';
import { keyBytes, maskNic, nicFamily, nicIndex, normalizeNic, sealNic } from '@lhc/shared/nic';
import { findPotentialDuplicates, normalizeName } from '@lhc/shared/patient-matching';
import { CoreDbService } from '../database/db.service';
import type { Principal } from '../security/jwt.guard';
import { AccessService } from './access.service';
import { HospitalAdminService } from './hospital-admin.service';
import type { PatientIdentityDto, RegisterPatientDto, VerifyNicDto } from './onboarding.dto';
import { lockWorkflow, normalizedPhone, OnboardingService, provisioningTransaction } from './onboarding.service';

function identity(dto: PatientIdentityDto) {
  const dateOfBirth = new Date(dto.dateOfBirth + 'T00:00:00.000Z');
  if (!Number.isFinite(dateOfBirth.getTime()) || dateOfBirth.toISOString().slice(0, 10) !== dto.dateOfBirth ||
      dto.dateOfBirth < '1900-01-01' || dateOfBirth.getTime() > Date.now()) {
    throw new BadRequestException('Enter a valid date of birth');
  }
  const { givenName, familyName } = dto;
  const displayName = `${givenName} ${familyName}`;
  const normalizedName = normalizeName(displayName);
  if (!normalizedName || !normalizeName(givenName) || !normalizeName(familyName))
    throw new BadRequestException('Enter the patient’s given and family names');
  return { givenName, familyName, displayName, normalizedName, dateOfBirth, phoneE164: normalizedPhone(dto.phone) };
}

export function verifiedNicLookup(raw: string) {
  let nic: string;
  try { nic = normalizeNic(raw); }
  catch { throw new BadRequestException('Enter a valid Sri Lankan NIC'); }
  return nicIndex(nic, 'verified', keyBytes(process.env.NIC_LOOKUP_KEY, 'NIC_LOOKUP_KEY'));
}

function nicEvidence(primary: string, alternate: string | undefined, birthYear: string) {
  try {
    const nics = [normalizeNic(primary)];
    if (alternate !== undefined) nics.push(normalizeNic(alternate));
    const family = nicFamily(nics[0], birthYear);
    if (nics.length === 2 && (nics[0].length === nics[1].length || nicFamily(nics[1], birthYear) !== family))
      throw new Error('Invalid alternate');
    const key = keyBytes(process.env.NIC_LOOKUP_KEY, 'NIC_LOOKUP_KEY');
    return { nics, familyIndex: nicIndex(family, 'family', key), key };
  } catch {
    throw new BadRequestException('Check the NIC format, year of birth and verified alternate');
  }
}

@Injectable()
export class PatientsService {
  constructor(
    private readonly data: CoreDbService,
    private readonly access: AccessService,
    private readonly hospitalAdmin: HospitalAdminService,
    private readonly accounts: OnboardingService,
  ) {}

  private async staff(principal: Principal, code?: string) {
    if (code) {
      const hospital = await this.hospitalAdmin.scope(principal, code);
      return { hospitalId: hospital.id, doctorId: undefined };
    }
    const doctor = await this.access.registeredDoctor(principal);
    return { hospitalId: doctor.hospitalId, doctorId: doctor.id };
  }

  private async candidates(tx: Prisma.TransactionClient, input: ReturnType<typeof identity>, hospitalId: string) {
    const select = { id: true, normalizedName: true, givenName: true, familyName: true, dateOfBirth: true, phoneE164: true } as const;
    const [sameNameAndBirth, samePhone] = await Promise.all([
      tx.patient.findMany({ where: { dateOfBirth: input.dateOfBirth, normalizedName: input.normalizedName },
        select, orderBy: { id: 'asc' }, take: 21 }),
      tx.patient.findMany({ where: { phoneE164: input.phoneE164 }, select, orderBy: { id: 'asc' }, take: 21 }),
    ]);
    const exact = sameNameAndBirth.filter(patient => patient.phoneE164 === input.phoneE164);
    const distinct = [...new Map([...sameNameAndBirth, ...samePhone].map(patient => [patient.id, patient])).values()];
    const matches = findPotentialDuplicates(input, distinct);
    const crowded = sameNameAndBirth.length > 20 || samePhone.length > 20;
    const reviewKey = canonicalHash({
      hospitalId, name: input.normalizedName, birth: input.dateOfBirth.toISOString(), phone: input.phoneE164,
      candidates: matches.map(match => match.candidate.id).sort(),
    });
    return { exact, matches, crowded, reviewKey };
  }

  async search(principal: Principal, dto: PatientIdentityDto, code?: string) {
    const input = identity(dto);
    const { hospitalId } = await this.staff(principal, code);
    const result = await this.candidates(this.data.db, input, hospitalId);
    const nicPatient = dto.nic ? await this.data.db.patient.findUnique({
      where: { nicFamilyIndex: nicEvidence(dto.nic, undefined, dto.dateOfBirth.slice(0, 4)).familyIndex },
      select: { id: true },
    }) : null;
    const exact = !result.crowded && result.exact.length === 1 &&
      (!nicPatient || nicPatient.id === result.exact[0].id) ? result.exact[0] : undefined;
    await this.data.db.administrativeAuditEvent.create({ data: {
      hospitalId, actorSub: principal.sub, action: 'PATIENT_IDENTITY_SEARCHED',
      targetKind: 'HOSPITAL', targetId: hospitalId, outcome: 'SUCCESS',
    } });
    return {
      status: exact ? 'MATCH' : nicPatient || result.matches.length ? 'REVIEW' : 'NO_MATCH',
      existingPatientId: exact?.id,
      reviewKey: !nicPatient && !result.crowded && result.exact.length === 0 && result.matches.length ? result.reviewKey : undefined,
      reasons: [...new Set(result.matches.flatMap(match => match.reasons))],
    };
  }

  async register(principal: Principal, dto: RegisterPatientDto, code?: string) {
    const input = identity(dto);
    const scope = await this.staff(principal, code);
    if (dto.existingPatientId && (dto.reviewKey || dto.distinctReason))
      throw new BadRequestException('Choose either an existing patient or a new registration');
    if (!dto.nic && (process.env.CONSENT_MODE === 'midnight' || dto.alternateNic))
      throw new BadRequestException('A verified NIC is required');
    const nic = dto.nic ? nicEvidence(dto.nic, dto.alternateNic, dto.dateOfBirth.slice(0, 4)) : undefined;
    return this.data.db.$transaction(async tx => {
      const { hospitalId, doctorId } = scope;
      for (const key of [`identity:dob:${dto.dateOfBirth}:${input.normalizedName}`, `identity:phone:${input.phoneE164}`,
        ...(nic ? [`identity:nic:${nic.familyIndex}`] : [])].sort()) {
        await lockWorkflow(tx, key);
      }
      await this.assertScope(tx, principal, scope);
      const result = await this.candidates(tx, input, hospitalId);
      const exact = !result.crowded && result.exact.length === 1 ? result.exact[0] : undefined;
      if (nic) {
        const registered = await tx.patient.findUnique({ where: { nicFamilyIndex: nic.familyIndex }, select: { id: true } });
        if (registered && registered.id !== dto.existingPatientId)
          throw new ConflictException('Identity requires registry review before registration');
      }
      if (result.crowded || result.exact.length > 1)
        throw new ConflictException('Identity could not be resolved safely. Confirm the demographics with the patient and contact the registry team.');
      let patientId: string;
      if (dto.existingPatientId) {
        if (exact?.id !== dto.existingPatientId) throw new ConflictException('The patient match has changed. Search again.');
        patientId = exact.id;
      } else {
        if (exact || (result.matches.length && (dto.reviewKey !== result.reviewKey || !dto.distinctReason)))
          throw new ConflictException('A matching patient may already exist. Review the results before registering.');
        const patient = await tx.patient.create({
          data: { ...input, email: dto.email?.toLowerCase(), gender: dto.gender, addressLine: dto.addressLine },
          select: { id: true },
        });
        patientId = patient.id;
      }
      if (nic) await this.saveNic(tx, patientId, nic, principal.sub);
      const inserted = await tx.patientIdentityMap.createMany({
        data: { patientId, hospitalId, localPatientRef: randomUUID(), coreManaged: true }, skipDuplicates: true,
      });
      if (inserted.count) await tx.auditEvent.create({ data: {
        patientId, hospitalId, doctorId, actorSub: principal.sub, outcome: 'SUCCESS',
        action: dto.existingPatientId ? 'PATIENT_ENROLLED' : result.matches.length ? 'PATIENT_REGISTERED_AFTER_REVIEW' : 'PATIENT_REGISTERED',
        ...(dto.distinctReason ? { metadata: { reviewReason: dto.distinctReason } } : {}),
      } });
      return { patientId, hospitalId, displayName: input.displayName, maskedNic: nic && maskNic(nic.nics[0]) };
    });
  }

  async lookupNic(principal: Principal, raw: string, code?: string) {
    const { hospitalId } = await this.staff(principal, code);
    const entry = await this.data.db.patientNic.findFirst({
      where: { lookupIndex: verifiedNicLookup(raw), patient: { identities: { some: { hospitalId } } } },
      select: { masked: true, patient: { select: { id: true, displayName: true } } },
    });
    await this.data.db.administrativeAuditEvent.create({ data: {
      hospitalId, actorSub: principal.sub, action: 'VERIFIED_NIC_LOOKUP',
      targetKind: 'HOSPITAL', targetId: hospitalId, outcome: 'SUCCESS',
    } });
    if (!entry) throw new NotFoundException('No eligible patient match');
    return { patientId: entry.patient.id, displayName: entry.patient.displayName, maskedNic: entry.masked };
  }

  async verifyNic(principal: Principal, patientId: string, dto: VerifyNicDto, code: string) {
    const scope = await this.staff(principal, code);
    return this.data.db.$transaction(async tx => {
      await this.assertScope(tx, principal, scope);
      const patient = await tx.patient.findFirst({
        where: { id: patientId, identities: { some: { hospitalId: scope.hospitalId } } },
        select: { dateOfBirth: true },
      });
      if (!patient) throw new NotFoundException('Patient is not enrolled at your hospital');
      const date = patient.dateOfBirth ?? new Date(`${dto.dateOfBirth}T00:00:00.000Z`);
      if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now() ||
          (!patient.dateOfBirth && date.toISOString().slice(0, 10) !== dto.dateOfBirth))
        throw new BadRequestException('Verify and enter the patient’s date of birth');
      const nic = nicEvidence(dto.nic, dto.alternateNic, date.toISOString().slice(0, 4));
      await lockWorkflow(tx, `identity:nic:${nic.familyIndex}`);
      if (!patient.dateOfBirth) {
        const changed = await tx.patient.updateMany({ where: { id: patientId, dateOfBirth: null }, data: { dateOfBirth: date } });
        if (!changed.count) throw new ConflictException('Patient demographics changed. Reload the directory');
      }
      await this.saveNic(tx, patientId, nic, principal.sub);
      await tx.auditEvent.create({ data: {
        patientId, hospitalId: scope.hospitalId, actorSub: principal.sub, action: 'PATIENT_NIC_VERIFIED', outcome: 'SUCCESS',
      } });
      return { maskedNic: maskNic(nic.nics[0]) };
    });
  }

  private async saveNic(tx: Prisma.TransactionClient, patientId: string, evidence: ReturnType<typeof nicEvidence>, actor: string) {
    const key = keyBytes(process.env.NIC_ENCRYPTION_KEY, 'NIC_ENCRYPTION_KEY');
    if (key.equals(evidence.key)) throw new Error('NIC encryption and lookup require independent keys');
    const owner = await tx.patient.findUnique({ where: { nicFamilyIndex: evidence.familyIndex }, select: { id: true } });
    if (owner && owner.id !== patientId) throw new ConflictException('NIC requires registry review');
    const changed = await tx.patient.updateMany({
      where: { id: patientId, OR: [{ nicFamilyIndex: null }, { nicFamilyIndex: evidence.familyIndex }] },
      data: { nicFamilyIndex: evidence.familyIndex },
    });
    if (!changed.count) throw new ConflictException('NIC differs from the verified identity');
    for (const nic of evidence.nics) {
      const lookupIndex = nicIndex(nic, 'verified', evidence.key);
      const format = nic.length === 10 ? 'OLD' : 'NEW';
      const existing = await tx.patientNic.findUnique({ where: { patientId_format: { patientId, format } } });
      if (existing?.lookupIndex === lookupIndex) continue;
      if (existing) throw new ConflictException('NIC differs from the verified identity');
      const saved = await tx.patientNic.createMany({ skipDuplicates: true, data: {
        lookupIndex, patientId, format, ciphertext: sealNic(nic, patientId, key), masked: maskNic(nic), verifiedBy: actor,
      } });
      if (!saved.count) throw new ConflictException('NIC requires registry review');
    }
  }

  async invitePatient(principal: Principal, patientId: string, code?: string) {
    const scope = await this.staff(principal, code);
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `patient-portal:${patientId}`);
      await this.assertScope(tx, principal, scope);
      const { hospitalId } = scope;
      const entry = await tx.patientIdentityMap.findUnique({
        where: { patientId_hospitalId: { patientId, hospitalId } }, include: { patient: true },
      });
      const patient = entry?.patient;
      if (!patient) throw new NotFoundException('Patient is not enrolled at your hospital');
      if (!patient.email || !patient.givenName || !patient.familyName)
        throw new BadRequestException('Patient registration requires a verified contact email for portal setup');
      let subject = patient.authSubject;
      if (subject) {
        const pending = await tx.accountInvitation.findFirst({ where: { authSubject: subject, hospitalId, role: 'patient' } });
        if (!pending) throw new ConflictException('The patient already has an account or another hospital manages their setup');
      } else {
        subject = await this.accounts.stage(tx, patient.email, patient.givenName, patient.familyName, 'patient', patient.id);
        await tx.patient.update({ where: { id: patient.id }, data: { authSubject: subject } });
      }
      await lockWorkflow(tx, `invitation:${subject}`);
      return this.accounts.invite(tx, principal, { authSubject: subject, hospitalId, email: patient.email, role: 'patient' });
    }, provisioningTransaction);
  }

  private async assertScope(tx: Prisma.TransactionClient, principal: Principal, scope: { hospitalId: string; doctorId?: string }) {
    const where = { hospitalId: scope.hospitalId, authSubject: principal.sub, active: true, hospital: { active: true } };
    const member = scope.doctorId
      ? await tx.doctor.findFirst({ where: { ...where, id: scope.doctorId, verified: true }, select: { id: true } })
      : await tx.hospitalOperator.findFirst({ where, select: { id: true } });
    if (!member) throw new ForbiddenException('Hospital authorization is no longer active');
  }
}
