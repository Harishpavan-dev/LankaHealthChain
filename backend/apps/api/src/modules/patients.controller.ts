import { Body, Controller, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { PatientIdentityDto, RegisterPatientDto } from './onboarding.dto';
import { PatientsService } from './patients.service';

@ApiTags('patient registration')
@ApiBearerAuth()
@UseGuards(JwtGuard, ThrottlerGuard)
@Controller({ version: '1' })
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Post('patients/search')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  search(@Req() req: AuthenticatedRequest, @Body() dto: PatientIdentityDto) {
    return this.patients.search(req.principal, dto);
  }

  @Post('patients')
  register(@Req() req: AuthenticatedRequest, @Body() dto: RegisterPatientDto) {
    return this.patients.register(req.principal, dto);
  }

  @Post('patients/:id/portal-invitation')
  invite(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.invitePatient(req.principal, id);
  }

  @Post('hospital-admin/hospitals/:code/patients/search')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  searchAsStaff(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Body() dto: PatientIdentityDto) {
    return this.patients.search(req.principal, dto, code);
  }

  @Post('hospital-admin/hospitals/:code/patients')
  registerAsStaff(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Body() dto: RegisterPatientDto) {
    return this.patients.register(req.principal, dto, code);
  }

  @Post('hospital-admin/hospitals/:code/patients/:id/portal-invitation')
  inviteAsStaff(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.invitePatient(req.principal, id, code);
  }
}
