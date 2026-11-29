import { Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query,Req,UseGuards } from '@nestjs/common';
import { ApiBearerAuth,ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard,Throttle } from '@nestjs/throttler';
import { JwtGuard,AuthenticatedRequest } from '../security/jwt.guard';
import { CreateMedicalRecordDto } from './create-record.dto';
import { CreateRecordService } from './create-record.service';
import { UpdateRecordDto } from './onboarding.dto';
@ApiTags('records') @ApiBearerAuth() @UseGuards(JwtGuard,ThrottlerGuard)
@Controller({path:'records',version:'1'})
export class CreateRecordController {
 constructor(private readonly service:CreateRecordService){}
 @Post() @Throttle({default:{limit:10,ttl:60000}})
 create(@Req() req:AuthenticatedRequest,@Body() dto:CreateMedicalRecordDto){return this.service.create(req.principal,dto);}
 @Get('local')
 list(@Req() req: AuthenticatedRequest, @Query('patientId', ParseUUIDPipe) patientId: string, @Query('cursor') cursor?: string) {
   return this.service.list(req.principal, patientId, cursor);
 }
 @Get('local/:id')
 read(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
   return this.service.read(req.principal, id);
 }
 @Patch(':id')
 @Throttle({default:{limit:10,ttl:60000}})
 update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRecordDto) {
   return this.service.update(req.principal, id, dto);
 }
}
