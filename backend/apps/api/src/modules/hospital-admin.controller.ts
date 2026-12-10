import {Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import {ApiBearerAuth,ApiTags} from '@nestjs/swagger';
import {ThrottlerGuard} from '@nestjs/throttler';
import {JwtGuard,AuthenticatedRequest} from '../security/jwt.guard';
import {HospitalAdminService} from './hospital-admin.service';
import {DoctorStatusDto,EnrollDoctorDto} from './governance.dto';
import { StaffAccountDto } from './onboarding.dto';
@ApiTags('hospital-administration') @ApiBearerAuth() @UseGuards(JwtGuard,ThrottlerGuard)
@Controller({path:'hospital-admin',version:'1'})
export class HospitalAdminController {
 constructor(private readonly service:HospitalAdminService){}
 @Get('hospitals') hospitals(@Req() req:AuthenticatedRequest){return this.service.hospitals(req.principal);}
 @Get('hospitals/:code/overview') overview(@Req() req:AuthenticatedRequest,@Param('code') code:string){return this.service.overview(req.principal,code);}
 @Get('hospitals/:code/consent-activity')
 consentActivity(@Req() req:AuthenticatedRequest,@Param('code') code:string){return this.service.consentActivity(req.principal,code);}
 @Get('hospitals/:code/doctors/page') doctors(@Req() req:AuthenticatedRequest,@Param('code') code:string,
   @Query() query:Record<string,unknown>){
   return this.service.doctorsPage(req.principal,code,{limit:query.limit,cursor:query.cursor,query:query.q,status:query.status});
 }
 @Post('hospitals/:code/doctors') enrollDoctor(@Req() req:AuthenticatedRequest,@Param('code') code:string,
   @Body() dto:EnrollDoctorDto){return this.service.enrollDoctor(req.principal,code,dto);}
 @Post('hospitals/:code/doctor-invitations')
 inviteDoctor(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Body() dto: StaffAccountDto) {
   return this.service.inviteNewDoctor(req.principal, code, dto);
 }
 @Post('hospitals/:code/doctors/:id/invitation')
 reissueDoctor(@Req() req: AuthenticatedRequest, @Param('code') code: string, @Param('id', ParseUUIDPipe) id: string) {
   return this.service.reissueDoctorInvitation(req.principal, code, id);
 }
 @Patch('hospitals/:code/doctors/:id') updateDoctor(@Req() req:AuthenticatedRequest,@Param('code') code:string,
   @Param('id',ParseUUIDPipe) id:string,@Body() dto:DoctorStatusDto){return this.service.updateDoctor(req.principal,code,id,dto);}
 @Get('hospitals/:code/audit/page') audit(@Req() req:AuthenticatedRequest,@Param('code') code:string,
   @Query('limit') limit?:string,@Query('cursor') cursor?:string){return this.service.auditPage(req.principal,code,limit,cursor);}
}
