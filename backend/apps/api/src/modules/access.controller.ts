import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { JwtGuard, AuthenticatedRequest } from '../security/jwt.guard';
import { AccessService } from './access.service';
import { RecordsService } from './records.service';
import { ConsentDecisionDto, ConsentDeviceDto, CreateAccessRequestDto, ReviewConsentLinkDto } from './access.dto';
import { MidnightConsentService } from './midnight-consent.service';

@ApiTags('access') @ApiBearerAuth() @UseGuards(JwtGuard, ThrottlerGuard)
@Controller({ version:'1' })
export class AccessController {
 constructor(private readonly svc: AccessService, private readonly records: RecordsService,
   private readonly midnight: MidnightConsentService) {}
 @Get('doctors/me/hospitals')
 doctorHospitals(@Req() req: AuthenticatedRequest, @Query('cursor', new ParseUUIDPipe({ optional: true })) cursor?: string) {
   return this.svc.doctorHospitals(req.principal, cursor);
 }
 @Post('access-requests') @Throttle({default:{limit:10,ttl:60000}})
 @ApiHeader({name:'Idempotency-Key',required:false,description:'Doctor-scoped retry key (8-128 chars); same key must use same payload'})
 create(@Req() req:AuthenticatedRequest, @Body() body:CreateAccessRequestDto,
   @Headers('idempotency-key') key?:string) {return this.svc.create(req.principal,body,key);}
 @Get('access-requests/mine') mine(@Req() req:AuthenticatedRequest) {return this.svc.mine(req.principal);}
 @Get('access-requests/mine/page') minePage(@Req() req:AuthenticatedRequest,
   @Query('limit') limit?:string,@Query('cursor') cursor?:string){return this.svc.minePage(req.principal,limit,cursor);}
 @Get('patients/me/access-requests') pending(@Req() req:AuthenticatedRequest) {return this.svc.pending(req.principal);}
 @Get('patients/me/timeline') timeline(@Req() req:AuthenticatedRequest) {return this.svc.timeline(req.principal);}
 @Get('patients/me/records/:id')
 patientRecord(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
   return this.records.forPatient(req.principal, id);
 }
 @Get('patients/me/timeline/page') timelinePage(@Req() req:AuthenticatedRequest,
   @Query('limit') limit?:string,@Query('cursor') cursor?:string,@Query('view') view?:string){
   return this.svc.timelinePage(req.principal,limit,cursor,view);
 }
 @Get('patients/me/consents') consents(@Req() req:AuthenticatedRequest) {return this.svc.myConsents(req.principal);}
 @Get('patients/me/consents/page') consentsPage(@Req() req:AuthenticatedRequest,
   @Query('limit') limit?:string,@Query('cursor') cursor?:string){return this.svc.myConsentsPage(req.principal,limit,cursor);}
 @Get('audit/me') audit(@Req() req:AuthenticatedRequest) {return this.svc.myAudit(req.principal);}
 @Get('audit/me/page') auditPage(@Req() req:AuthenticatedRequest,
   @Query('limit') limit?:string,@Query('cursor') cursor?:string){return this.svc.auditPage(req.principal,limit,cursor);}
 @Post('access-requests/:id/approve') approve(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,
   @Body() body?: ConsentDecisionDto) {return this.svc.approve(req.principal,id,body);}
 @Post('access-requests/:id/reject') reject(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,
   @Body() body?: ConsentDecisionDto) {return this.svc.reject(req.principal,id,body);}
 @Post('consents/:id/revoke') revoke(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string,
   @Body() body?: ConsentDecisionDto) {return this.svc.revoke(req.principal,id,body);}
 @Post('access-requests/:id/resend') @Throttle({default:{limit:5,ttl:60000}})
 resend(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string) {return this.svc.resend(req.principal,id);}
 @Post('consent-links/review') @Throttle({default:{limit:12,ttl:60000}})
 review(@Req() req:AuthenticatedRequest,@Body() body:ReviewConsentLinkDto) {return this.midnight.review(req.principal,body.token);}
 @Post('patients/me/consent-device') @Throttle({default:{limit:5,ttl:60000}})
 enrollDevice(@Req() req:AuthenticatedRequest,@Body() body:ConsentDeviceDto) {return this.midnight.enrollDevice(req.principal,body);}
 @Post('access-requests/:id/grant-challenge') @Throttle({default:{limit:12,ttl:60000}})
 grantChallenge(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string) {return this.midnight.challenge(req.principal,id,'grant');}
 @Post('consents/:id/revoke-challenge') @Throttle({default:{limit:12,ttl:60000}})
 revokeChallenge(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string) {return this.midnight.challenge(req.principal,id,'revoke');}
}
