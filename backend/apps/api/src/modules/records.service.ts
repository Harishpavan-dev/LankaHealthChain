import { mapBounded } from '@lhc/shared/bounded-concurrency';
import { BadRequestException } from '@nestjs/common';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CoreDbService } from '../database/db.service';
import { AccessService } from './access.service';
import { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { isConsentValid } from '@lhc/shared/authorization';
import { isDoctorOperational } from '@lhc/shared/doctor-policy';
import { RecordSourceService } from './record-source.service';
import { MidnightConsentService, midnightEnabled } from './midnight-consent.service';

@Injectable()
export class RecordsService {
 constructor(private readonly data: CoreDbService, private readonly access: AccessService,
   private readonly source: RecordSourceService, private readonly midnight: MidnightConsentService) {}
 async forPatient(principal: Principal, id: string) {
   requireRole(principal, 'patient');
   const record = await this.data.db.medicalRecordIndex.findFirst({
     where: { id, patient: { authSubject: principal.sub } }, include: { hospital: true },
   });
   if (!record) throw new NotFoundException('Record not found');
   const mapping = await this.data.db.patientIdentityMap.findUnique({
     where: { patientId_hospitalId: { patientId: record.patientId, hospitalId: record.hospitalId } },
   });
   if (!mapping) throw new ConflictException('Missing hospital identity mapping');
   const resource = await this.source.load(record, record.hospital, mapping.localPatientRef);
   await this.data.db.auditEvent.create({ data: {
     actorSub: principal.sub, patientId: record.patientId, hospitalId: record.hospitalId,
     recordIndexId: id, action: 'PATIENT_RECORD_VIEWED', outcome: 'LOCAL_INTEGRITY_VALID',
   } });
   return { resource, recordVersion: record.recordVersion, anchorStatus: record.anchorStatus };
 }
 async forAccessRequest(principal:Principal, requestId:string, page?:{limit:number;cursor?:string}) {
   const doctor = await this.access.registeredDoctor(principal);
   const request = await this.data.db.accessRequest.findUnique({where:{id:requestId},include:{consent:true}});
   if (!request || request.doctorId !== doctor.id) throw new NotFoundException('Request not found');
   if (request.status !== 'APPROVED' || !request.consent) throw new ForbiddenException('Consent not active');
   const consentId = request.consent.id;
   const live = midnightEnabled();
   if (!live && process.env.CONSENT_MODE !== 'local-demo')
     throw new ServiceUnavailableException('Midnight verifier is not configured; record access disabled');
   // Reject expired or revoked consent even when there are no indexed records.
   // Per-record checks below also protect long-running multi-hospital reads.
   const activeConsent = await this.data.db.consent.findUnique({where:{id:consentId}});
   const now = new Date();
   if (!activeConsent || activeConsent.status !== 'ACTIVE' || activeConsent.revokedAt ||
       activeConsent.patientId !== request.patientId || activeConsent.doctorId !== doctor.id ||
       activeConsent.hospitalId !== doctor.hospitalId || activeConsent.purpose !== request.purpose ||
       activeConsent.expiresAt <= now) throw new ForbiddenException('Consent revoked, expired, or out of scope');
   if (live) {
     try { await this.midnight.verifyGrant(request, activeConsent); }
     catch (error) {
       await this.data.db.auditEvent.create({ data: {
         actorSub: principal.sub, patientId: request.patientId, requestId, hospitalId: doctor.hospitalId,
         doctorId: doctor.id, action: 'MIDNIGHT_ACCESS_CHECK', outcome: 'DENIED',
       } });
       throw error;
     }
   } else if (request.midnightKey) {
     throw new ForbiddenException('Midnight authorization is required for this request');
   }
   const recordWhere = {
     patientId: request.patientId, resourceType: { in: request.requestedTypes },
     ...(request.sourceHospitalId ? { hospitalId: request.sourceHospitalId } : {}),
   };
   if(page?.cursor){
     const cursorRecord=await this.data.db.medicalRecordIndex.findFirst({
       where:{...recordWhere,id:page.cursor},select:{id:true},
     });
     if(!cursorRecord)throw new BadRequestException('Invalid patient-scoped medical record cursor');
   }
   const fetched = await this.data.db.medicalRecordIndex.findMany({
     where:recordWhere,
     include:{hospital:true},orderBy:[{createdAt:'desc'},{id:'desc'}],
     take:page?page.limit+1:101,
     ...(page?.cursor?{cursor:{id:page.cursor},skip:1}:{}),
   });
   if(!page && fetched.length>100)
     throw new BadRequestException('Too many records for unpaged retrieval; use /records/page');
   const records=page?fetched.slice(0,page.limit):fetched;
   const identities = await this.data.db.patientIdentityMap.findMany({where:{patientId:request.patientId}});
   const result = await mapBounded(records,4,async record => {
     // Re-read consent before each release: revocation blocks NEW reads (not prior downloads).
     const fresh = await this.data.db.consent.findUnique({where:{id:consentId}});
     if (!isConsentValid(fresh, {
       patientId:request.patientId, doctorId:doctor.id, hospitalId:doctor.hospitalId,
       purpose:request.purpose, resourceType:record.resourceType, now:new Date(),
     })) throw new ForbiddenException('Consent revoked, expired, or out of scope');
     const mapping = identities.find(i=>i.hospitalId===record.hospitalId);
     if (!mapping) throw new ConflictException('Missing hospital identity mapping');
     let resource;
     try {
       resource = await this.source.load(record, record.hospital, mapping.localPatientRef);
     } catch (error) {
       await this.audit(principal.sub, request.patientId, requestId, record.id, record.hospitalId, doctor.id,
         error instanceof ConflictException ? 'INTEGRITY_MISMATCH' : 'SOURCE_UNAVAILABLE');
       throw error;
     }
     // Prevent record release if consent changed during outbound hospital call.
     const latest = await this.data.db.consent.findUnique({where:{id:consentId}});
     if (!isConsentValid(latest, {
       patientId:request.patientId,doctorId:doctor.id,hospitalId:doctor.hospitalId,
       purpose:request.purpose,resourceType:record.resourceType,now:new Date(),
     })) {
       await this.audit(principal.sub,request.patientId,requestId,record.id,record.hospitalId,doctor.id,'CONSENT_CHANGED');
       throw new ForbiddenException('Consent no longer active');
     }
     // IMPORTANT: local integrity check != Cardano confirmation.
     await this.audit(principal.sub,request.patientId,requestId,record.id,record.hospitalId,doctor.id,'LOCAL_INTEGRITY_VALID');
     return {recordId:record.id,clinicalRecordId:record.rootRecordId ?? record.id,recordVersion:record.recordVersion,sourceHospital:record.hospital.name,
       resource,integrity:{localHash:'MATCH',cardano:record.anchorStatus},
       consentVerification: live ? 'MIDNIGHT_CONFIRMED' : 'LOCAL_DEMO_NOT_MIDNIGHT'};
   });
   // Final gate after every asynchronous hospital response: do not emit a
   // partially authorized batch if a consent was revoked mid-flight OR if a
   // network administrator has disabled the doctor or treating hospital.
   const sourceIds = [...new Set(records.map(record => record.hospitalId))];
   if (live) await this.midnight.verifyGrant(request, activeConsent);
   const [finalDoctor,finalHospital,finalConsent,activeSources]=await Promise.all([
     this.data.db.doctor.findUnique({where:{id:doctor.id},select:{id:true,hospitalId:true,active:true,verified:true}}),
     this.data.db.hospital.findUnique({where:{id:doctor.hospitalId},select:{id:true,active:true}}),
     this.data.db.consent.findUnique({where:{id:consentId}}),
     this.data.db.hospital.count({where:{id:{in:sourceIds},active:true}}),
   ]);
   if(!isDoctorOperational(finalDoctor,finalHospital))
     throw new ForbiddenException('Doctor or hospital authorization was withdrawn during retrieval');
   if (activeSources !== sourceIds.length) throw new ServiceUnavailableException('A source hospital was deactivated during retrieval');
   if(records.some(r=>!isConsentValid(finalConsent,{patientId:request.patientId,
       doctorId:doctor.id,hospitalId:doctor.hospitalId,purpose:request.purpose,
       resourceType:r.resourceType,now:new Date()})) ||
      !isConsentValid(finalConsent,{patientId:request.patientId,doctorId:doctor.id,
       hospitalId:doctor.hospitalId,purpose:request.purpose,
       resourceType:request.requestedTypes[0],now:new Date()}))
       throw new ForbiddenException('Consent changed before the batch could be returned');
   return page ? {items:result,nextCursor:fetched.length>page.limit?records.at(-1)?.id??null:null} : result;
 }
 private async audit(actorSub:string,patientId:string,requestId:string,recordIndexId:string,hospitalId:string,doctorId:string,outcome:string) {
   await this.data.db.auditEvent.create({data:{actorSub,patientId,requestId,recordIndexId,hospitalId,doctorId,action:'RECORD_ACCESS',outcome}});
 }
}
