import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsIn, IsUUID } from 'class-validator';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { ReferralsService } from './referrals.service';

export class ReferralCreateDto {
  @IsUUID() id!: string;
  @IsUUID() patientId!: string;
  @IsUUID() destinationHospitalId!: string;
  @IsIn(['CONSULTATION', 'FOLLOW_UP', 'TRANSFER']) category!: string;
}

export class ReferralDecisionDto {
  @IsIn(['SHARED', 'DECLINED', 'ACCEPTED', 'CLOSED', 'CANCELLED']) decision!: string;
}

@Controller({ version: '1' })
@UseGuards(JwtGuard, ThrottlerGuard)
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get('referrals')
  mine(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    return this.referrals.doctorList(req.principal, cursor);
  }

  @Post('referrals')
  create(@Req() req: AuthenticatedRequest, @Body() dto: ReferralCreateDto) {
    return this.referrals.create(req.principal, dto);
  }

  @Patch('referrals/:id')
  change(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReferralDecisionDto) {
    return this.referrals.doctorDecision(req.principal, id, dto.decision);
  }

  @Get('patients/me/referrals')
  patientReferrals(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    return this.referrals.patientList(req.principal, cursor);
  }

  @Patch('patients/me/referrals/:id')
  patientDecision(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReferralDecisionDto) {
    return this.referrals.patientDecision(req.principal, id, dto.decision);
  }
}
