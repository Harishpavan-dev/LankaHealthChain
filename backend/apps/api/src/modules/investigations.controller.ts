import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsIn, IsUUID, ValidateIf } from 'class-validator';
import { pageResult } from '@lhc/shared/pagination';
import { CoreDbService } from '../database/db.service';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { lockWorkflow } from './onboarding.service';

class OpenInvestigationDto {
  @IsUUID() eventId!: string;
  @IsIn(['UNUSUAL_ACCESS', 'INTEGRITY_FAILURE', 'POLICY_REVIEW']) category!: string;
}
class InvestigationDecisionDto {
  @IsIn(['IN_REVIEW', 'RESOLVED']) status!: string;
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) severity!: string;
  @ValidateIf((_obj, value) => value !== undefined)
  @IsIn(['AUTHORIZED', 'POLICY_VIOLATION', 'FOLLOW_UP_REQUIRED']) finding?: string;
}
const evidence = {
  id: true, category: true, status: true, severity: true, finding: true, createdAt: true, updatedAt: true,
  event: { select: { id: true, action: true, outcome: true, createdAt: true } },
} as const;

@Controller({ path: 'security-audit/cases', version: '1' })
@UseGuards(JwtGuard, ThrottlerGuard)
export class InvestigationsController {
  constructor(private readonly data: CoreDbService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    requireRole(req.principal, 'security_auditor');
    return pageResult(await this.data.db.auditCase.findMany({
      where: { id: cursor ? { gt: cursor } : undefined }, select: evidence, orderBy: { id: 'asc' }, take: 26,
    }), 25);
  }

  @Post()
  async open(@Req() req: AuthenticatedRequest, @Body() dto: OpenInvestigationDto) {
    requireRole(req.principal, 'security_auditor');
    return this.data.db.$transaction(async tx => {
      const event = await tx.auditEvent.findUnique({ where: { id: dto.eventId }, select: { hospitalId: true } });
      if (!event) throw new NotFoundException('Audit event unavailable');
      const item = await tx.auditCase.create({ data: { ...dto, openedBy: req.principal.sub }, select: evidence });
      await tx.administrativeAuditEvent.create({ data: { actorSub: req.principal.sub, hospitalId: event.hospitalId,
        action: 'AUDIT_CASE_OPENED', targetKind: 'AUDIT_CASE', targetId: item.id, outcome: 'SUCCESS' } });
      return item;
    });
  }

  @Patch(':id')
  async change(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InvestigationDecisionDto) {
    requireRole(req.principal, 'security_auditor');
    if (dto.status === 'RESOLVED' && !dto.finding) throw new ConflictException('Select a finding to resolve the case');
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `audit-case:${id}`);
      const item = await tx.auditCase.findUnique({ where: { id }, select: { status: true, patientId: true } });
      if (!item) throw new NotFoundException('Investigation unavailable');
      if (item.status === 'RESOLVED') throw new ConflictException('Investigation already resolved');
      const updated = await tx.auditCase.update({ where: { id }, data: dto, select: evidence });
      await tx.administrativeAuditEvent.create({ data: { actorSub: req.principal.sub,
        action: 'AUDIT_CASE_UPDATED', targetKind: 'AUDIT_CASE', targetId: id, outcome: dto.status } });
      if (item.patientId && dto.status === 'RESOLVED')
        await tx.patientNotification.create({ data: { patientId: item.patientId, kind: 'ACCESS_REPORT_REVIEWED' } });
      return updated;
    });
  }
}
