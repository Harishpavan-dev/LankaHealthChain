import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { ActivateAccountDto, HospitalCreateDto, HospitalUpdateDto } from './onboarding.dto';
import { OnboardingService } from './onboarding.service';

@ApiTags('hospital registry')
@ApiBearerAuth()
@UseGuards(JwtGuard, ThrottlerGuard)
@Controller({ path: 'admin/hospitals', version: '1' })
export class HospitalRegistryController {
  constructor(private readonly service: OnboardingService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
    return this.service.listHospitals(req.principal, cursor);
  }

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() body: HospitalCreateDto) {
    return this.service.createHospital(req.principal, body);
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
