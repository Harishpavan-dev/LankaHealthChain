import {BadRequestException,Injectable} from '@nestjs/common';
import {CoreDbService} from '../database/db.service';
import type {Principal} from '../security/jwt.guard';
import {requireRole} from '../security/roles';
import {maskAuditEvent} from '@lhc/shared/governance';
import {parsePageCursor,parsePageLimit,pageResult} from '@lhc/shared/pagination';
import { isUUID } from 'class-validator';

function auditFilters(filters: Record<string, unknown> = {}) {
  const { hospitalId, actorSub, action, from, to } = filters;
  if (hospitalId !== undefined && (typeof hospitalId !== 'string' || !isUUID(hospitalId)) ||
      actorSub !== undefined && (typeof actorSub !== 'string' || !/^[\w:@.-]{1,128}$/.test(actorSub)) ||
      action !== undefined && (typeof action !== 'string' || !/^[A-Z0-9_]{1,80}$/.test(action)))
    throw new BadRequestException('Invalid audit filter');
  function day(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Enter dates as YYYY-MM-DD');
    const result = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value)
      throw new BadRequestException('Invalid audit date');
    return result;
  }
  const gte = day(from);
  const through = day(to);
  if (gte && through && gte > through) throw new BadRequestException('Start date must be on or before the end date');
  const lt = through ? new Date(through.getTime() + 86400000) : undefined;
  return { hospitalId, actorSub, action, createdAt: { gte, lt } };
}
@Injectable()
export class SecurityAuditService {
 constructor(private readonly data:CoreDbService){}
 async summary(principal:Principal){
   requireRole(principal,'security_auditor');
   const [access,administrative]=await Promise.all([
     this.data.db.auditEvent.groupBy({by:['action','outcome'],_count:{id:true}}),
     this.data.db.administrativeAuditEvent.groupBy({by:['action','outcome'],_count:{id:true}}),
   ]);
   return {access:access.map(r=>({action:r.action,outcome:r.outcome,count:r._count.id})),
      administrative:administrative.map(r=>({action:r.action,outcome:r.outcome,count:r._count.id})),
      clinicalDataExposed:false,identifiersExposed:false};
 }
 async eventsPage(principal:Principal,rawLimit?:string,rawCursor?:string,filters?:Record<string,unknown>){
   requireRole(principal,'security_auditor');
   let limit:number,cursor:string|undefined;
   try {limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}catch{throw new BadRequestException('Invalid pagination');}
   const where=auditFilters(filters);
   if(cursor){
     const own=await this.data.db.auditEvent.findFirst({where:{...where,id:cursor},select:{id:true}});
     if(!own)throw new BadRequestException('Invalid audit cursor');
   }
   // Explicit select makes it impossible to accidentally serialize patientId, actorSub, metadata or record IDs.
   const items=await this.data.db.auditEvent.findMany({
     where,
     select:{id:true,action:true,outcome:true,createdAt:true},
     orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,
     ...(cursor?{cursor:{id:cursor},skip:1}:{}),
   });
   const paged=pageResult(items,limit);
   return {...paged,items:paged.items.map(maskAuditEvent)};
 }
 async adminEventsPage(principal:Principal,rawLimit?:string,rawCursor?:string,filters?:Record<string,unknown>){
   requireRole(principal,'security_auditor');
   let limit:number,cursor:string|undefined;
   try {limit=parsePageLimit(rawLimit);cursor=parsePageCursor(rawCursor);}catch{throw new BadRequestException('Invalid pagination');}
   const where=auditFilters(filters);
   if(cursor){
     const own=await this.data.db.administrativeAuditEvent.findFirst({where:{...where,id:cursor},select:{id:true}});
     if(!own)throw new BadRequestException('Invalid audit cursor');
   }
   const items=await this.data.db.administrativeAuditEvent.findMany({
     where,
     select:{id:true,action:true,outcome:true,targetKind:true,createdAt:true},
     orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit+1,
     ...(cursor?{cursor:{id:cursor},skip:1}:{}),
   });
   return pageResult(items,limit);
 }
}
