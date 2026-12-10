import { Controller,Get,Param,ParseUUIDPipe,Req,UseGuards,NotFoundException,ForbiddenException,ServiceUnavailableException } from '@nestjs/common';
import { ApiBearerAuth,ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard,Throttle } from '@nestjs/throttler';
import { JwtGuard,AuthenticatedRequest } from '../security/jwt.guard';
import { CoreDbService } from '../database/db.service';
import { AccessService } from './access.service';
import { CardanoService } from './cardano.service';
import { MidnightConsentService, midnightEnabled } from './midnight-consent.service';
@ApiTags('verification') @ApiBearerAuth() @UseGuards(JwtGuard,ThrottlerGuard)
@Controller({path:'records',version:'1'})
export class VerificationController {
 constructor(private readonly data:CoreDbService,private readonly access:AccessService,private readonly cardano:CardanoService,
   private readonly midnight: MidnightConsentService){}
 @Get(':id/verification') @Throttle({default:{limit:10,ttl:60000}})
 async status(@Req() req:AuthenticatedRequest,@Param('id',ParseUUIDPipe) id:string){
  const record=await this.data.db.medicalRecordIndex.findUnique({where:{id},select:{
    patientId:true,doctorId:true,hospitalId:true,resourceType:true,integrityCommitment:true,anchorStatus:true,
  }});
  if(!record)throw new NotFoundException('Record reference not found');
  if(req.principal.roles.includes('patient')){
    const owner=await this.data.db.patient.findUnique({where:{authSubject:req.principal.sub}});
    if(!owner || owner.id!==record.patientId)throw new NotFoundException('Record reference not found');
  }else{
    const doctor=await this.access.registeredDoctor(req.principal);
    if (record.doctorId !== doctor.id || record.hospitalId !== doctor.hospitalId) {
      const live = midnightEnabled();
      if (!live && process.env.CONSENT_MODE !== 'local-demo')
        throw new ServiceUnavailableException('Midnight verifier is not configured');
      const valid=await this.data.db.consent.findFirst({where:{patientId:record.patientId,doctorId:doctor.id,
        hospitalId:doctor.hospitalId,status:'ACTIVE',revokedAt:null,expiresAt:{gt:new Date()},
        allowedTypes:{has:record.resourceType}, request: {
          status: 'APPROVED', requestedTypes: { has: record.resourceType },
          ...(live ? { sourceHospitalId: record.hospitalId, midnightKey: { not: null } } : {
            OR: [{ sourceHospitalId: null }, { sourceHospitalId: record.hospitalId }], midnightKey: null,
          }),
        } }, include: { request: true }, orderBy: { createdAt: 'desc' } });
      if(!valid)throw new ForbiddenException('Active scoped consent required');
      if (live) await this.midnight.verifyGrant(valid.request, valid);
    }
  }
  const anchor = await this.data.db.recordAnchor.findFirst({
    where: { recordIndexId: id, status: record.anchorStatus, batchId: { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { batchId: true, inclusionProof: true },
  });
  return this.cardano.verifyRecord(id,record.integrityCommitment,anchor ?? undefined);
 }
}
