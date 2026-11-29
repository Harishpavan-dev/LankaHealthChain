import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { HospitalCreateDto, HospitalLifecycleDto, HospitalUpdateDto } from './onboarding.dto';
import { OnboardingService } from './onboarding.service';

@ApiTags('hospital registry')
@ApiBearerAuth()
@UseGuards(JwtGuard, ThrottlerGuard)
@Controller({ path: 'admin/hospitals', version: '1' })
export class HospitalRegistryController {
  constructor(private readonly service: OnboardingService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string,
    @Query('q') q?: string, @Query('status') status?: string) {
    return this.service.listHospitals(req.principal, cursor, q, status);
  }

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() body: HospitalCreateDto) {
    return this.service.submitHospital(req.principal, body);
  }

  @Patch(':id/lifecycle')
  lifecycle(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: HospitalLifecycleDto) {
    return this.service.transitionHospital(req.principal, id, body.status);
  }

  @Get(':id')
  detail(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.hospitalDetail(req.principal, id);
  }

  @Patch(':id')
  update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: HospitalUpdateDto) {
    return this.service.updateHospital(req.principal, id, body);
  }

  @Post(':id/admin-invitation')
  reissue(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.reissueHospitalAdmin(req.principal, id);
  }
}
