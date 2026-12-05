import {parsePageLimit,parsePageCursor,pageResult} from '@lhc/shared/pagination';
import {decisionDeadline,isRequestPendingAndLive} from '@lhc/shared/approval-policy';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CoreDbService } from '../database/db.service';
import { Principal } from '../security/jwt.guard';
import { requireRole } from '../security/roles';
import { CreateAccessRequestDto } from './access.dto';
import { normalizeIdempotencyKey, accessRequestFingerprint } from '@lhc/shared/idempotency';
import { isDoctorOperational } from '@lhc/shared/doctor-policy';

type TimelineReference = {
  id: string;
  resourceType: string;
  recordVersion: number;
  anchorStatus: string;
  createdAt: Date;
  hospital: { name: string };
};

@Injectable()
export class AccessService {
 constructor(private readonly data: CoreDbService) {}
 private async patient(sub: string) {
   const p = await this.data.db.patient.findUnique({ where: { authSubject: sub } });
   if (!p) throw new NotFoundException('Patient profile not enrolled');
   return p;
 }
 async registeredDoctor(principal: Principal) {
   requireRole(principal, 'doctor');
   const eligible = await this.data.db.doctor.findMany({
     where: { authSubject: principal.sub, hospitalId: principal.hospitalId, active: true, verified: true, hospital: { active: true } },
     take: 2,
   });
   if (!eligible.length) throw new ForbiddenException('No verified doctor assignment at this hospital');
   if (eligible.length > 1) throw new BadRequestException('Select the hospital for this operation');
   return eligible[0];
 }
 async doctorHospitals(principal: Principal, cursor?: string) {
   requireRole(principal, 'doctor');
   const rows = await this.data.db.doctor.findMany({
     where: { authSubject: principal.sub, active: true, verified: true, hospital: { active: true }, id: cursor ? { gt: cursor } : undefined },
     select: { id: true, hospital: { select: { id: true, code: true, name: true } } },
     orderBy: { id: 'asc' }, take: 51,
   });
   return pageResult(rows, 50);
 }
 async create(principal: Principal, body: CreateAccessRequestDto, rawKey?:string) {
   let key:string|undefined;
   try {key=normalizeIdempotencyKey(rawKey);} catch {throw new BadRequestException('Invalid Idempotency-Key');}
   const fingerprint=key?accessRequestFingerprint(body):undefined;
   const doctor = await this.registeredDoctor(principal);
   // Existing matching retry returns the original request and does not create a
   // duplicate notification/audit event. The unique index protects concurrent replicas.
   const existing=key?await this.data.db.accessRequest.findUnique({
     where:{doctorId_clientRequestKey:{doctorId:doctor.id,clientRequestKey:key}},
   }):null;
   if(existing){
     if(existing.clientRequestFingerprint!==fingerprint) throw new ConflictException('Idempotency-Key reused for a different request');
     return existing;
   }
   const patient = await this.data.db.patient.findFirst({
     where: { id: body.patientId, identities: { some: { hospitalId: doctor.hospitalId } } },
     select: { id: true },
   });
   if (!patient) throw new NotFoundException('Patient is not enrolled at the treating hospital');
   try {return await this.data.db.$transaction(async tx => {
     const policy = await tx.networkPolicy.findUnique({ where: { id: 1 }, select: { requestDecisionHours: true } });
     const request = await tx.accessRequest.create({ data: {
       patientId: patient.id, doctorId: doctor.id, purpose: body.purpose,
       requestedTypes: body.requestedTypes, requestedDurationMinutes: body.requestedDurationMinutes,
       clientRequestKey:key,clientRequestFingerprint:fingerprint,
       decisionDeadlineAt: decisionDeadline(new Date(), policy?.requestDecisionHours),
     }});
     await tx.auditEvent.create({ data: {
       patientId: patient.id, actorSub: principal.sub, action: 'ACCESS_REQUEST_CREATED',
       hospitalId: doctor.hospitalId, doctorId: doctor.id, requestId: request.id, outcome: 'PENDING',
     }});
     await tx.patientNotification.create({data:{patientId: patient.id, kind:'ACCESS_REQUEST_RECEIVED'}});
     return request;
   });} catch(error){
     // Two replicas racing to insert the same key: read the winner.
     if(key && error && typeof error==='object' && (error as {code?:string}).code==='P2002'){
       const winner=await this.data.db.accessRequest.findUnique({
         where:{doctorId_clientRequestKey:{doctorId:doctor.id,clientRequestKey:key}},
       });
       if(winner?.clientRequestFingerprint===fingerprint) return winner;
       throw new ConflictException('Idempotency-Key reused for a different request');
     }
     throw error;
   }
 }
 async mine(principal: Principal) {
   const doctor = await this.registeredDoctor(principal);
   return this.data.db.accessRequest.findMany({ where: { doctorId: doctor.id }, orderBy: { createdAt:'desc' }, take:100 });
 }
 /** Returns a stable, doctor-scoped keyset page; rejects foreign cursors. */
 async minePage(principal: Principal,rawLimit?:string,rawCursor?:string) {
   const doctor=await this.registeredDoctor(principal);
   let limit:number,cursor:string|undefined;
   try {limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}
   catch {throw new BadRequestException('Invalid page limit or cursor');}
   if(cursor){
     const own=await this.data.db.accessRequest.findFirst({where:{id:cursor,doctorId:doctor.id},select:{id:true}});
     if(!own)throw new BadRequestException('Invalid cursor for doctor request history');
   }
   const items=await this.data.db.accessRequest.findMany({
     where:{doctorId:doctor.id},orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,
     ...(cursor?{cursor:{id:cursor},skip:1}:{}),
   });
   return pageResult(items,limit);
 }
 async pending(principal: Principal) {
   requireRole(principal, 'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.accessRequest.findMany({ where: { patientId: patient.id, status:'PENDING', decisionDeadlineAt:{gt:new Date()} },
     include: { doctor: { select: { displayName:true, hospital: { select: {name:true} } } } },
     orderBy: { createdAt:'desc' }, take: 100 });
 }
 async approve(principal: Principal, requestId: string) {
   requireRole(principal, 'patient');
   const patient = await this.patient(principal.sub);
   if (process.env.CONSENT_MODE !== 'local-demo')
     throw new ServiceUnavailableException('Midnight consent integration is not implemented. Fail closed.');
   return this.data.db.$transaction(async tx => {
     const request = await tx.accessRequest.findUnique({
       where: { id: requestId },
       include: { doctor: { include: { hospital: { select: { id: true, active: true } } } } },
     });
     if (!request || request.patientId !== patient.id) throw new NotFoundException('Request not found');
     if (!isRequestPendingAndLive(request)) throw new ConflictException('Access request is no longer active');
     if (!isDoctorOperational(request.doctor, request.doctor.hospital))
       throw new ForbiddenException('Requesting doctor or hospital is no longer authorized');
     const changed = await tx.accessRequest.updateMany({
       where: {
         id: requestId, status: 'PENDING', decisionDeadlineAt: { gt: new Date() },
         doctor: { active: true, verified: true, hospital: { active: true } },
       },
       data: { status: 'APPROVED' },
     });
     if (changed.count !== 1) throw new ConflictException('Access request can no longer be approved');
     const expiresAt = new Date(Date.now() + request.requestedDurationMinutes * 60000);
     const consent = await tx.consent.create({ data: {
       requestId, patientId: patient.id, doctorId: request.doctorId,
       hospitalId: request.doctor.hospitalId, purpose: request.purpose,
       allowedTypes: request.requestedTypes, status:'ACTIVE', expiresAt,
     }});
     await tx.auditEvent.create({ data: {
       patientId: patient.id, actorSub: principal.sub, requestId, hospitalId:request.doctor.hospitalId,
       doctorId:request.doctorId, action:'CONSENT_APPROVED_LOCAL_DEMO', outcome:'ACTIVE',
     }});
     await tx.patientNotification.create({data:{patientId:patient.id,kind:'LOCAL_CONSENT_APPROVED'}});
     return { ...consent, verificationMode:'LOCAL_DEMO_NOT_MIDNIGHT' };
   });
 }
 async reject(principal: Principal, requestId: string) {
   requireRole(principal,'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.$transaction(async tx => {
     const updated = await tx.accessRequest.updateMany({ where:{ id:requestId, patientId:patient.id, status:'PENDING', decisionDeadlineAt:{gt:new Date()} }, data:{status:'REJECTED'} });
     if (!updated.count) throw new ConflictException('Pending request not found');
     await tx.auditEvent.create({ data:{patientId:patient.id,actorSub:principal.sub,requestId,action:'ACCESS_REQUEST_REJECTED',outcome:'DENIED'} });
     await tx.patientNotification.create({data:{patientId:patient.id,kind:'ACCESS_REQUEST_REJECTED'}});
     return { status:'REJECTED' };
   });
 }
 async revoke(principal: Principal, consentId: string) {
   requireRole(principal,'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.$transaction(async tx => {
     const consent = await tx.consent.findUnique({ where:{id:consentId} });
     if (!consent || consent.patientId !== patient.id) throw new NotFoundException('Consent not found');
     const updated = await tx.consent.updateMany({ where:{id:consentId,status:'ACTIVE'}, data:{status:'REVOKED',revokedAt:new Date()} });
     if (!updated.count) throw new ConflictException('Consent already revoked');
     await tx.accessRequest.update({where:{id:consent.requestId},data:{status:'REVOKED'}});
     await tx.auditEvent.create({ data:{patientId:patient.id,actorSub:principal.sub,requestId:consent.requestId,hospitalId:consent.hospitalId,
       doctorId:consent.doctorId,action:'CONSENT_REVOKED_LOCAL_DEMO',outcome:'REVOKED'} });
     await tx.patientNotification.create({data:{patientId:patient.id,kind:'LOCAL_CONSENT_REVOKED'}});
     return { status:'REVOKED', verificationMode:'LOCAL_DEMO_NOT_MIDNIGHT' };
   });
 }
 async timeline(principal: Principal) {
   requireRole(principal,'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.medicalRecordIndex.findMany({ where:{ patientId:patient.id },
     select: {id:true,resourceType:true,recordVersion:true,anchorStatus:true,createdAt:true,hospital:{select:{name:true}}},
     orderBy:{createdAt:'desc'},take:100 });
 }
 async myConsents(principal: Principal) {
   requireRole(principal,'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.consent.findMany({ where:{patientId:patient.id}, orderBy:{createdAt:'desc'},take:100 });
 }
 /** Bound consents to authenticated patient before resolving the cursor. */
 async myConsentsPage(principal: Principal,rawLimit?:string,rawCursor?:string) {
   requireRole(principal,'patient');
   const patient=await this.patient(principal.sub);
   let limit:number,cursor:string|undefined;
   try {limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}
   catch {throw new BadRequestException('Invalid page limit or cursor');}
   if(cursor){
     const own=await this.data.db.consent.findFirst({where:{id:cursor,patientId:patient.id},select:{id:true}});
     if(!own)throw new BadRequestException('Invalid cursor for patient consent history');
   }
   const items=await this.data.db.consent.findMany({
     where:{patientId:patient.id},orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,
     ...(cursor?{cursor:{id:cursor},skip:1}:{}),
   });
   return pageResult(items,limit);
 }
 async myAudit(principal: Principal) {
   requireRole(principal,'patient');
   const patient = await this.patient(principal.sub);
   return this.data.db.auditEvent.findMany({ where:{patientId:patient.id},orderBy:{createdAt:'desc'},take:100 });
 }
 /** Keyset pagination, bound to the authenticated patient. Other patients'
  * cursor IDs are rejected instead of being used as an oracle.
  */
 async timelinePage(principal:Principal,rawLimit?:string,rawCursor?:string,view='all'){
   requireRole(principal,'patient');
   const patient=await this.patient(principal.sub);
   let limit:number,cursor:string|undefined;
   try{limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}
   catch{throw new BadRequestException('Invalid page limit or cursor');}
   if(view !== 'all' && view !== 'latest') throw new BadRequestException('Invalid patient timeline view');
   const anchor = cursor ? await this.data.db.medicalRecordIndex.findFirst({
     where: { id: cursor, patientId: patient.id }, select: { id: true, createdAt: true },
   }) : null;
   if(cursor && !anchor) throw new BadRequestException('Invalid cursor for patient timeline');

   // An exact revision remains a valid cursor after a newer revision supersedes it.
   const items = await this.data.db.$queryRaw<TimelineReference[]>`
     SELECT r.id, r."resourceType", r."recordVersion", r."anchorStatus", r."createdAt",
            json_build_object('name', h.name) AS hospital
     FROM "MedicalRecordIndex" r
     JOIN "Hospital" h ON h.id = r."hospitalId"
     WHERE r."patientId" = ${patient.id}::uuid
       AND (${!anchor} OR (r."createdAt", r.id) < (${anchor?.createdAt ?? null}::timestamptz, ${anchor?.id ?? null}::uuid))
       AND (${view === 'all'} OR NOT EXISTS (
         SELECT 1 FROM "MedicalRecordIndex" newer
         WHERE newer."patientId" = r."patientId"
           AND newer."hospitalId" = r."hospitalId"
           AND newer."remoteRecordId" = r."remoteRecordId"
           AND newer."recordVersion" > r."recordVersion"
       ))
     ORDER BY r."createdAt" DESC, r.id DESC
     LIMIT ${limit + 1}`;
   return pageResult(items,limit);
 }
 async auditPage(principal:Principal,rawLimit?:string,rawCursor?:string){
   requireRole(principal,'patient');
   const patient=await this.patient(principal.sub);
   let limit:number,cursor:string|undefined;
   try{limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}
   catch{throw new BadRequestException('Invalid page limit or cursor');}
   if(cursor){
     const own=await this.data.db.auditEvent.findFirst({where:{id:cursor,patientId:patient.id},select:{id:true}});
     if(!own)throw new BadRequestException('Invalid cursor for audit history');
   }
   const items=await this.data.db.auditEvent.findMany({where:{patientId:patient.id},
     orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,
     select:{id:true,requestId:true,action:true,outcome:true,createdAt:true,hospital:{select:{name:true}}},
     ...(cursor?{skip:1,cursor:{id:cursor}}:{}),
   });
   const page=pageResult(items,limit);
   const ids=page.items.flatMap(item=>item.requestId?[item.requestId]:[]);
   const requests=ids.length ? await this.data.db.accessRequest.findMany({where:{id:{in:ids},patientId:patient.id},
     select:{id:true,purpose:true}}) : [];
   const purposes=new Map(requests.map(item=>[item.id,item.purpose]));
   return {...page,items:page.items.map(({requestId,...item})=>({...item,purpose:requestId?purposes.get(requestId):undefined}))};
 }
}
