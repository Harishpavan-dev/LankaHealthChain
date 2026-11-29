import {
  Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch,
  Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsISO8601, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';
import { pageResult } from '@lhc/shared/pagination';
import { CoreDbService } from '../database/db.service';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { AccessService } from './access.service';

const profile = { id: true, displayName: true, dateOfBirth: true, email: true, phoneE164: true, addressLine: true, updatedAt: true } as const;

class UpdatePatientProfileDto {
  @IsISO8601({ strict: true }) expectedUpdatedAt!: string;
  @ValidateIf((_obj, value) => value !== null)
  @IsString() @Length(1, 240) @Matches(/^[^\u0000-\u001f]+$/) addressLine!: string | null;
}
class ReportAccessDto {
  @IsUUID() eventId!: string;
}

@Controller({ path: 'patients', version: '1' })
@UseGuards(JwtGuard, ThrottlerGuard)
export class PatientExperienceController {
  constructor(private readonly data: CoreDbService, private readonly access: AccessService) {}

  @Get('me/profile')
  async profile(@Req() req: AuthenticatedRequest) {
    requireRole(req.principal, 'patient');
    const patient = await this.data.db.patient.findUnique({ where: { authSubject: req.principal.sub }, select: profile });
    if (!patient) throw new NotFoundException('Patient profile unavailable');
    return patient;
  }

  @Patch('me/profile')
  async update(@Req() req: AuthenticatedRequest, @Body() dto: UpdatePatientProfileDto) {
    const patient = await this.profile(req);
    const expected = new Date(dto.expectedUpdatedAt);
    return this.data.db.$transaction(async tx => {
      const changed = await tx.patient.updateMany({
        where: { id: patient.id, authSubject: req.principal.sub, updatedAt: expected },
        data: { addressLine: dto.addressLine?.trim() || null, updatedAt: new Date(Math.max(Date.now(), expected.getTime() + 1)) },
      });
      if (!changed.count) throw new ConflictException('Profile changed. Reload it before saving.');
      await tx.auditEvent.create({ data: {
        actorSub: req.principal.sub, patientId: patient.id, action: 'PATIENT_ADDRESS_UPDATED', outcome: 'SUCCESS',
      } });
      return tx.patient.findUniqueOrThrow({ where: { id: patient.id }, select: profile });
    });
  }

  @Get('me/notifications')
  async notifications(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    const patient = await this.profile(req);
    if (cursor && !await this.data.db.patientNotification.findFirst({ where: { id: cursor, patientId: patient.id }, select: { id: true } }))
      throw new NotFoundException('Notification cursor unavailable');
    return pageResult(await this.data.db.patientNotification.findMany({
      where: { patientId: patient.id }, select: { id: true, kind: true, readAt: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    }), 25);
  }

  @Patch('me/notifications/:id')
  async readNotification(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const patient = await this.profile(req);
    const notification = await this.data.db.patientNotification.findFirst({ where: { id, patientId: patient.id } });
    if (!notification) throw new NotFoundException('Notification unavailable');
    await this.data.db.patientNotification.updateMany({
      where: { id, patientId: patient.id, readAt: null }, data: { readAt: new Date() },
    });
    return { read: true };
  }

  @Post('me/access-reports')
  async report(@Req() req: AuthenticatedRequest, @Body() dto: ReportAccessDto) {
    const patient = await this.profile(req);
    return this.data.db.$transaction(async tx => {
      const event = await tx.auditEvent.findFirst({
        where: { id: dto.eventId, patientId: patient.id, action: { in: ['RECORD_ACCESS', 'LOCAL_RECORD_READ', 'RECORD_ACCESSED'] } },
        select: { id: true, hospitalId: true },
      });
      if (!event) throw new NotFoundException('Reportable access event unavailable');
      const item = await tx.auditCase.upsert({
        where: { patientId_eventId: { patientId: patient.id, eventId: event.id } }, update: {},
        create: { patientId: patient.id, eventId: event.id, openedBy: req.principal.sub, category: 'PATIENT_ACCESS_REPORT' },
        select: { id: true, status: true },
      });
      return item;
    });
  }

  @Get(':id/local-timeline')
  async localTimeline(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) patientId: string,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    const doctor = await this.access.registeredDoctor(req.principal);
    const enrollment = await this.data.db.patientIdentityMap.findUnique({
      where: { patientId_hospitalId: { patientId, hospitalId: doctor.hospitalId } },
      select: { patient: { select: { id: true, displayName: true, dateOfBirth: true } } },
    });
    if (!enrollment) throw new NotFoundException('Patient not enrolled at this hospital');
    const where = { patientId, hospitalId: doctor.hospitalId, doctorId: doctor.id };
    if (cursor && !await this.data.db.medicalRecordIndex.findFirst({ where: { ...where, id: cursor }, select: { id: true } }))
      throw new NotFoundException('Record cursor unavailable');
    const records = await this.data.db.medicalRecordIndex.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26,
      select: { id: true, rootRecordId: true, resourceType: true, recordVersion: true, createdAt: true, anchorStatus: true },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    await this.data.db.auditEvent.create({ data: {
      actorSub: req.principal.sub, patientId, hospitalId: doctor.hospitalId, doctorId: doctor.id,
      action: 'LOCAL_PATIENT_TIMELINE_OPENED', outcome: 'SUCCESS',
    } });
    return { patient: enrollment.patient, ...pageResult(records, 25) };
  }
}
