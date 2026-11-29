import { Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsIn, IsInt, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { pageResult } from '@lhc/shared/pagination';
import { RESEARCH_MIN_CELL, suppressSmallCells } from '@lhc/shared/governance';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { CoreDbService } from '../database/db.service';
import { lockWorkflow } from './onboarding.service';

class ResearchRequestDto {
  @IsString() @Length(5, 120) @Matches(/^[^\u0000-\u001f]+$/) projectName!: string;
  @IsString() @Length(10, 500) @Matches(/^[^\u0000-\u001f]+$/) purpose!: string;
  @IsInt() @Min(1) @Max(180) durationDays!: number;
  @ValidateIf((_obj, value) => value !== undefined)
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9. _/-]{0,159}$/) authorizationReference?: string;
}
class ResearchDecisionDto {
  @IsIn(['APPROVED', 'REJECTED']) status!: string;
}
const requestSummary = {
  id: true, projectName: true, purpose: true, durationDays: true, status: true,
  authorizationReference: true, createdAt: true, decidedAt: true,
} as const;

@Controller({ version: '1' })
@UseGuards(JwtGuard, ThrottlerGuard)
export class ResearchRequestsController {
  constructor(private readonly data: CoreDbService) {}

  @Get('research/requests')
  async mine(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    requireRole(req.principal, 'researcher');
    return pageResult(await this.data.db.researchRequest.findMany({
      where: { authSubject: req.principal.sub, id: cursor ? { gt: cursor } : undefined },
      select: requestSummary, orderBy: { id: 'asc' }, take: 26,
    }), 25);
  }

  @Post('research/requests')
  async submit(@Req() req: AuthenticatedRequest, @Body() dto: ResearchRequestDto) {
    requireRole(req.principal, 'researcher');
    return this.data.db.$transaction(async tx => {
      await lockWorkflow(tx, `research-request:${req.principal.sub}`);
      if (await tx.researchRequest.findFirst({ where: { authSubject: req.principal.sub, status: 'PENDING' }, select: { id: true } }))
        throw new ConflictException('You already have a pending research request');
      const research = await tx.researchRequest.create({
        data: { ...dto, authSubject: req.principal.sub }, select: requestSummary,
      });
      await tx.administrativeAuditEvent.create({ data: { actorSub: req.principal.sub,
        action: 'RESEARCH_REQUEST_SUBMITTED', targetKind: 'RESEARCH_REQUEST', targetId: research.id, outcome: 'PENDING' } });
      return research;
    });
  }

  @Get('admin/research-requests')
  async pending(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    requireRole(req.principal, 'network_admin');
    return pageResult(await this.data.db.researchRequest.findMany({
      where: { status: 'PENDING', id: cursor ? { gt: cursor } : undefined },
      select: requestSummary, orderBy: { id: 'asc' }, take: 26,
    }), 25);
  }

  @Patch('admin/research-requests/:id')
  async decide(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResearchDecisionDto) {
    requireRole(req.principal, 'network_admin');
    if (dto.status === 'APPROVED' && (process.env.NODE_ENV === 'production' || process.env.RESEARCH_MODE !== 'synthetic-demo'))
      throw new ServiceUnavailableException('Aggregate approval requires the synthetic research environment');
    return this.data.db.$transaction(async tx => {
      const request = await tx.researchRequest.findUnique({ where: { id } });
      if (!request) throw new NotFoundException('Research request unavailable');
      await lockWorkflow(tx, `research-request:${request.authSubject}`);
      const now = new Date();
      const changed = await tx.researchRequest.updateMany({ where: { id, status: 'PENDING' }, data: { ...dto, decidedAt: now } });
      if (!changed.count) throw new ConflictException('Research request already decided');
      if (dto.status === 'APPROVED') {
        const categories = await tx.$queryRaw<Array<{ resourceType: string; count: number }>>`
          SELECT "resourceType", count(DISTINCT "patientId")::integer AS count
          FROM "MedicalRecordIndex" GROUP BY "resourceType" ORDER BY "resourceType"`;
        const dataset = suppressSmallCells(categories, RESEARCH_MIN_CELL);
        const grant = { projectName: request.projectName, purpose: request.purpose, active: true,
          expiresAt: new Date(now.getTime() + request.durationDays * 86400000), approvedAt: now, dataset };
        await tx.researchGrant.upsert({ where: { authSubject: request.authSubject }, update: grant,
          create: { ...grant, authSubject: request.authSubject } });
      }
      await tx.administrativeAuditEvent.create({ data: { actorSub: req.principal.sub,
        action: 'RESEARCH_REQUEST_' + dto.status, targetKind: 'RESEARCH_REQUEST', targetId: id, outcome: dto.status } });
      return tx.researchRequest.findUniqueOrThrow({ where: { id }, select: requestSummary });
    });
  }
}
