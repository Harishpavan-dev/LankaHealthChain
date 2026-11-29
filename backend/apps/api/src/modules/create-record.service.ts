import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@lhc/database';
import { createCommitment } from '@lhc/shared/crypto';
import { bindFhirPatient, isFhirRecordId, validateDemoClinicalWrite } from '@lhc/shared/fhir';
import { permittedHospitalUrl } from '@lhc/shared/hospital-endpoints';
import { issueRecordToken } from '@lhc/shared/internal-token';
import { matchesExistingRecord } from '@lhc/shared/record-consistency';
import { parsePageCursor, pageResult } from '@lhc/shared/pagination';
import { CoreDbService } from '../database/db.service';
import type { Principal } from '../security/jwt.guard';
import { AccessService } from './access.service';
import type { CreateMedicalRecordDto } from './create-record.dto';
import type { UpdateRecordDto } from './onboarding.dto';
import { lockWorkflow } from './onboarding.service';
import { RecordSourceService } from './record-source.service';

function clinicalResource(resource: Record<string, unknown>, id: string, localPatientRef: string, version?: number) {
  const linked = bindFhirPatient({ ...resource, id }, localPatientRef);
  if (version !== undefined) {
    const meta = linked.meta;
    if (meta !== undefined && (!meta || typeof meta !== 'object' || Array.isArray(meta)))
      throw new BadRequestException('FHIR meta must be an object');
    linked.meta = { ...meta, versionId: String(version) };
  }
  if (!validateDemoClinicalWrite(linked)) throw new BadRequestException('Invalid or oversized FHIR R4 resource');
  return linked;
}

type RecordRow = {
  id: string; rootRecordId: string | null; doctorId: string | null; hospitalId: string; patientId: string;
  resourceType: string; recordVersion: number; anchorStatus: string; createdAt: Date;
};

function summary(row: RecordRow) {
  return {
    id: row.rootRecordId ?? row.id, revisionId: row.id, patientId: row.patientId, hospitalId: row.hospitalId,
    doctorId: row.doctorId, resourceType: row.resourceType, recordVersion: row.recordVersion,
    anchorStatus: row.anchorStatus, createdAt: row.createdAt, integrityVerification: 'LOCAL_COMMITMENT_ONLY',
  };
}

@Injectable()
export class CreateRecordService {
  constructor(private readonly data: CoreDbService, private readonly access: AccessService, private readonly source: RecordSourceService) {}

  async create(principal: Principal, dto: CreateMedicalRecordDto) {
    const doctor = await this.access.registeredDoctor(principal);
    const hospital = await this.data.db.hospital.findUniqueOrThrow({ where: { id: doctor.hospitalId } });
    const identity = await this.mapping(this.data.db, dto.patientId, hospital.id);
    const remoteRecordId = dto.resource.id === undefined ? randomUUID() : dto.resource.id;
    if (!isFhirRecordId(remoteRecordId)) throw new BadRequestException('Invalid FHIR resource id');
    const isCore = identity.coreManaged || !hospital.baseUrl ||
      dto.resource.resourceType === 'Encounter' || dto.resource.resourceType === 'DocumentReference';
    const resource = clinicalResource(dto.resource, remoteRecordId, identity.localPatientRef, isCore ? 1 : undefined);
    const resourceType = resource.resourceType as string;
    const locator = { hospitalId: hospital.id, remoteRecordId, recordVersion: 1 };
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `record:${hospital.id}:${remoteRecordId}`);
      await this.assertDoctor(tx, principal, doctor.id, hospital.id);
      const existing = await tx.medicalRecordIndex.findUnique({ where: { hospitalId_remoteRecordId_recordVersion: locator } });
      if (existing) {
        if (existing.doctorId !== doctor.id || !matchesExistingRecord(existing, dto.patientId, resourceType, resource))
          throw new ConflictException('A different record already exists with this id');
        return { ...summary(existing), sourceHospital: hospital.name };
      }
      if (!isCore) await this.legacyWrite(hospital, identity.localPatientRef, remoteRecordId, resourceType, resource);
      const proof = createCommitment(resource);
      const record = await tx.medicalRecordIndex.create({ data: {
        ...locator, patientId: dto.patientId, doctorId: doctor.id, resourceType,
        integrityCommitment: proof.commitment, nonceHex: proof.nonceHex,
        ...(isCore ? { storageMode: 'CORE', fhir: resource as Prisma.InputJsonObject } : {}),
      } });
      await this.registerRevision(tx, principal.sub, record, 'MEDICAL_RECORD_REGISTERED');
      return { ...summary(record), sourceHospital: hospital.name };
    }, { timeout: 12_000 });
  }

  async update(principal: Principal, id: string, dto: UpdateRecordDto) {
    const doctor = await this.access.registeredDoctor(principal);
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `revision:${id}`);
      await this.assertDoctor(tx, principal, doctor.id, doctor.hospitalId);
      const base = await tx.medicalRecordIndex.findFirst({
        where: { id, rootRecordId: null, hospitalId: doctor.hospitalId, doctorId: doctor.id, recordVersion: 1 },
      });
      if (!base) throw new NotFoundException('Record not found among your authored records');
      const identity = await this.mapping(tx, base.patientId, base.hospitalId);
      const current = await this.latest(tx, base.id);
      if (dto.resource.resourceType !== base.resourceType) throw new BadRequestException('Record resource type cannot change');
      if (dto.resource.id !== undefined && dto.resource.id !== base.remoteRecordId)
        throw new BadRequestException('FHIR resource id cannot change');
      const version = dto.expectedVersion + 1;
      const resource = clinicalResource(dto.resource, base.remoteRecordId, identity.localPatientRef, version);
      if (current.recordVersion !== dto.expectedVersion) {
        if (current.recordVersion === version && matchesExistingRecord(current, base.patientId, base.resourceType, resource)) {
          return summary(current);
        }
        throw new ConflictException('This record has changed. Reload the latest revision before editing.');
      }
      const proof = createCommitment(resource);
      const record = await tx.medicalRecordIndex.create({ data: {
        rootRecordId: base.id, patientId: base.patientId, doctorId: doctor.id, hospitalId: base.hospitalId,
        remoteRecordId: base.remoteRecordId, resourceType: base.resourceType, recordVersion: version,
        integrityCommitment: proof.commitment, nonceHex: proof.nonceHex, storageMode: 'CORE',
        fhir: resource as Prisma.InputJsonObject,
      } });
      await this.registerRevision(tx, principal.sub, record, 'MEDICAL_RECORD_REVISED');
      return summary(record);
    });
  }

  async list(principal: Principal, patientId: string, rawCursor?: string) {
    const doctor = await this.access.registeredDoctor(principal);
    await this.mapping(this.data.db, patientId, doctor.hospitalId);
    let cursor: string | undefined;
    try { cursor = parsePageCursor(rawCursor); } catch { throw new BadRequestException('Invalid records cursor'); }
    const where = { patientId, hospitalId: doctor.hospitalId, doctorId: doctor.id, rootRecordId: null, recordVersion: 1 };
    if (cursor && !await this.data.db.medicalRecordIndex.findFirst({ where: { ...where, id: cursor }, select: { id: true } }))
      throw new BadRequestException('Invalid scoped records cursor');
    const rows = await this.data.db.medicalRecordIndex.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { revisions: { orderBy: { recordVersion: 'desc' }, take: 1 } },
    });
    return pageResult(rows.map(row => summary(row.revisions[0] ?? row)), 25);
  }

  async read(principal: Principal, id: string) {
    const doctor = await this.access.registeredDoctor(principal);
    const base = await this.data.db.medicalRecordIndex.findFirst({
      where: { id, hospitalId: doctor.hospitalId, doctorId: doctor.id, rootRecordId: null, recordVersion: 1 },
      include: { hospital: true },
    });
    if (!base) throw new NotFoundException('Record not found among your authored records');
    const identity = await this.mapping(this.data.db, base.patientId, base.hospitalId);
    const current = await this.latest(this.data.db, base.id);
    const resource = await this.source.load(current, base.hospital, identity.localPatientRef);
    await this.assertDoctor(this.data.db, principal, doctor.id, doctor.hospitalId);
    await this.data.db.auditEvent.create({ data: {
      patientId: base.patientId, hospitalId: base.hospitalId, doctorId: doctor.id, actorSub: principal.sub,
      recordIndexId: current.id, action: 'LOCAL_RECORD_READ', outcome: 'LOCAL_INTEGRITY_VALID',
    } });
    return { ...summary(current), resource };
  }

  private latest(tx: Prisma.TransactionClient, id: string) {
    return tx.medicalRecordIndex.findFirstOrThrow({
      where: { OR: [{ id }, { rootRecordId: id }] }, orderBy: { recordVersion: 'desc' },
    });
  }

  private async mapping(tx: Prisma.TransactionClient, patientId: string, hospitalId: string) {
    const map = await tx.patientIdentityMap.findUnique({ where: { patientId_hospitalId: { patientId, hospitalId } } });
    if (!map) throw new NotFoundException('Patient is not enrolled at your hospital');
    return map;
  }

  private async assertDoctor(tx: Prisma.TransactionClient, principal: Principal, doctorId: string, hospitalId: string) {
    const doctor = await tx.doctor.findFirst({
      where: { id: doctorId, authSubject: principal.sub, hospitalId, active: true, verified: true, hospital: { active: true } },
      select: { id: true },
    });
    if (!doctor) throw new ForbiddenException('Clinical authorization is no longer active');
  }

  private async registerRevision(tx: Prisma.TransactionClient, actorSub: string, record: RecordRow, action: string) {
    await tx.outboxEvent.create({ data: { eventType: 'RECORD_REGISTERED', aggregateId: record.id, payload: { recordIndexId: record.id } } });
    await tx.patientNotification.create({data:{patientId:record.patientId,kind:action==='MEDICAL_RECORD_REVISED'?'RECORD_UPDATED':'RECORD_AVAILABLE'}});
    await tx.auditEvent.create({ data: {
      patientId: record.patientId, hospitalId: record.hospitalId, doctorId: record.doctorId, actorSub,
      recordIndexId: record.id, action, outcome: 'PENDING_CARDANO',
    } });
  }

  private async legacyWrite(hospital: { code: string; baseUrl: string }, localPatientRef: string, id: string,
    resourceType: string, resource: Record<string, unknown>) {
    let response: Response;
    try {
      const token = issueRecordToken({ action: 'write', hospitalCode: hospital.code, externalRecordId: id,
        localPatientId: localPatientRef, resourceType, version: 1 },
      process.env[`HOSPITAL_${hospital.code.toUpperCase()}_TOKEN_SECRET`] || '');
      const url = permittedHospitalUrl(hospital.code, hospital.baseUrl, '/internal/v1/records');
      response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ externalId: id, localPatientId: localPatientRef, version: 1, resourceType, fhir: resource }),
      });
    } catch {
      throw new ServiceUnavailableException('Source hospital is unavailable');
    }
    if (response.status === 409) throw new ConflictException('A different hospital record already exists with this id');
    if (!response.ok) throw new ServiceUnavailableException('Hospital did not confirm record storage');
  }
}
