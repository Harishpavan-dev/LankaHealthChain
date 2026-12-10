import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsBoolean, IsString, Length, Matches, ValidateIf } from 'class-validator';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { CoreDbService } from '../database/db.service';
import { HospitalAdminService } from './hospital-admin.service';
import { isUniqueConflict } from './onboarding.service';
import { pageResult } from '@lhc/shared/pagination';

class DepartmentCreateDto {
  @Matches(/^[a-z][a-z0-9-]{1,31}$/) code!: string;
  @IsString() @Length(2, 120) @Matches(/^\S(?:[^\u0000-\u001f]*\S)$/) name!: string;
}

class DepartmentUpdateDto {
  @ValidateIf((_obj, value) => value !== undefined)
  @IsString() @Length(2, 120) @Matches(/^\S(?:[^\u0000-\u001f]*\S)$/) name?: string;
  @ValidateIf((_obj, value) => value !== undefined)
  @IsBoolean() active?: boolean;
}

@Controller({ path: 'hospital-admin/hospitals', version: '1' })
@UseGuards(JwtGuard, ThrottlerGuard)
export class HospitalOperationsController {
  constructor(private readonly data: CoreDbService, private readonly admin: HospitalAdminService) {}

  @Get(':code/departments')
  async departments(@Req() req: AuthenticatedRequest, @Param('code') code: string,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    const hospital = await this.admin.scope(req.principal, code);
    return pageResult(await this.data.db.department.findMany({
      where: { hospitalId: hospital.id, id: cursor ? { gt: cursor } : undefined },
      select: { id: true, code: true, name: true, active: true, _count: { select: { members: true } } },
      orderBy: { id: 'asc' }, take: 51,
    }), 50);
  }

  @Post(':code/departments')
  async createDepartment(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Body() dto: DepartmentCreateDto) {
    const hospital = await this.admin.scope(req.principal, code);
    try {
      return await this.data.db.$transaction(async tx => {
        const department = await tx.department.create({ data: { ...dto, hospitalId: hospital.id } });
        await tx.administrativeAuditEvent.create({ data: {
          hospitalId: hospital.id, actorSub: req.principal.sub, action: 'DEPARTMENT_CREATED',
          targetKind: 'DEPARTMENT', targetId: department.id, outcome: 'SUCCESS',
        } });
        return department;
      });
    } catch (error) {
      if (isUniqueConflict(error)) throw new ConflictException('Department code is already registered at this hospital');
      throw error;
    }
  }

  @Patch(':code/departments/:id')
  async updateDepartment(@Req() req: AuthenticatedRequest, @Param('code') code: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepartmentUpdateDto) {
    const hospital = await this.admin.scope(req.principal, code);
    return this.data.db.$transaction(async tx => {
      const result = await tx.department.updateMany({ where: { id, hospitalId: hospital.id }, data: dto });
      if (!result.count) throw new NotFoundException('Department not found at your hospital');
      await tx.administrativeAuditEvent.create({ data: {
        hospitalId: hospital.id, actorSub: req.principal.sub, action: 'DEPARTMENT_UPDATED',
        targetKind: 'DEPARTMENT', targetId: id, outcome: 'SUCCESS',
      } });
      return tx.department.findUniqueOrThrow({ where: { id } });
    });
  }

  @Get(':code/patient-directory')
  async patients(@Req() req: AuthenticatedRequest, @Param('code') code: string,
    @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
    @Query('patientId', new ParseUUIDPipe({ optional: true })) patientId?: string) {
    const hospital = await this.admin.scope(req.principal, code);
    return pageResult(await this.data.db.patientIdentityMap.findMany({
      where: { hospitalId: hospital.id, patientId, id: cursor ? { gt: cursor } : undefined },
      select: { id: true, patient: { select: { id: true, displayName: true, dateOfBirth: true,
        nationalIdentities: { select: { masked: true }, orderBy: { format: 'asc' } } } } },
      orderBy: { id: 'asc' }, take: 26,
    }), 25);
  }
}
