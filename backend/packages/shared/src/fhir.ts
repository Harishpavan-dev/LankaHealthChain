/** Small FHIR R4 subset for an entirely synthetic hackathon demonstration.
 * NOT a replacement for HL7 profile/terminology validation at a real hospital.
 */
const TYPES = ['Observation','DiagnosticReport','MedicationRequest','AllergyIntolerance','Condition','Encounter','DocumentReference'] as const;
const REF = /^Patient\/[a-zA-Z0-9._-]{1,80}$/;
const ID = /^[a-zA-Z0-9._-]{1,64}$/;
const isObject = (value:unknown): value is Record<string,unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const refValue = (obj:unknown):string|null => isObject(obj) && typeof obj.reference === 'string' && REF.test(obj.reference) ? obj.reference : null;

export function isFhirRecordId(id: unknown): id is string {
 return typeof id === 'string' && ID.test(id) && id !== '.' && id !== '..';
}
/** In FHIR R4 AllergyIntolerance links by `patient`, NOT `subject`. */
export function fhirPatientReference(resource:unknown):string|null {
 if(!isObject(resource))return null;
 if(resource.resourceType==='AllergyIntolerance')return refValue(resource.patient);
 return refValue(resource.subject);
}
/** Avoid leaking or trusting a caller-supplied subject/patient link.
 * Return a new resource with the server-validated hospital-local patient ref.
 */
export function bindFhirPatient(resource:Record<string,unknown>, localPatientRef:string):Record<string,unknown> {
 if(!/^[a-zA-Z0-9._-]{1,80}$/.test(localPatientRef))throw new Error('Invalid hospital-local patient reference');
 const {subject: _subject, patient: _patient, ...body} = resource;
 const link={reference:`Patient/${localPatientRef}`};
 return resource.resourceType==='AllergyIntolerance' ? {...body,patient:link} : {...body,subject:link};
}
/** Basic resource-envelope gate, including R4 patient reference semantics. */
export function isSupportedFhirResource(resource:unknown):resource is Record<string,unknown> {
 if(!isObject(resource))return false;
 const type=resource.resourceType;
 if(typeof type!=='string' || !(TYPES as readonly string[]).includes(type))return false;
 if(!isFhirRecordId(resource.id) || !fhirPatientReference(resource))return false;
 if(type==='AllergyIntolerance' && 'subject' in resource)return false;
 const needsStatus=type!=='Condition' && type!=='AllergyIntolerance';
 return !needsStatus || (typeof resource.status==='string' && resource.status.length>0);
}
function codeable(value:unknown):boolean {
 if(!isObject(value))return false;
 if(typeof value.text==='string' && value.text.trim().length>0 && value.text.length<=1024)return true;
 return Array.isArray(value.coding) && value.coding.length>0 && value.coding.length<=10 &&
   value.coding.some((v:unknown)=>isObject(v) && typeof v.code==='string' && v.code.length>0 && v.code.length<=128);
}

function inlineDocument(resource: Record<string, unknown>): boolean {
 const content = resource.content;
 if (!Array.isArray(content) || content.length !== 1 || !isObject(content[0])) return false;
 const attachment = content[0].attachment;
 if (!isObject(attachment) || attachment.url !== undefined || typeof attachment.data !== 'string' ||
     attachment.data.length > 174764 || !/^[A-Za-z0-9+/]+={0,2}$/.test(attachment.data)) return false;
 const bytes = Buffer.from(attachment.data, 'base64');
 if (bytes.toString('base64') !== attachment.data || bytes.length > 131072 || attachment.size !== bytes.length) return false;
 if (attachment.contentType === 'application/pdf')
   return bytes.subarray(0, 5).toString('ascii') === '%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF'));
 if (attachment.contentType === 'image/png')
   return bytes.length >= 45 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
     bytes.subarray(12, 16).toString('ascii') === 'IHDR' && bytes.subarray(-8, -4).toString('ascii') === 'IEND';
 return false;
}
/** Lightweight demo-write validation (bounded JSON, minimal mandatory R4 fields).
 * A production gateway must use actual FHIR R4 profiles, terminology and signature checks.
 */
export function validateDemoClinicalWrite(resource:unknown, maxBytes=256*1024):resource is Record<string,unknown> {
 if(!isSupportedFhirResource(resource))return false;
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1024)return false;
 let bytes:number;
 try{bytes=Buffer.byteLength(JSON.stringify(resource),'utf8');}catch{return false;}
 if(bytes>maxBytes)return false;
 switch(resource.resourceType){
  case 'Observation':
   if(!['registered','preliminary','final','amended','corrected','cancelled','entered-in-error','unknown'].includes(resource.status as string) || !codeable(resource.code))return false;
   if(resource.valueQuantity!==undefined){
    const q=resource.valueQuantity;
    if(!isObject(q) || typeof q.value!=='number' || !Number.isFinite(q.value) || typeof q.unit!=='string' || q.unit.length>128)return false;
   }
   return true;
  case 'DiagnosticReport':
   return ['registered','partial','preliminary','final','amended','corrected','appended','cancelled','entered-in-error','unknown'].includes(resource.status as string) && codeable(resource.code);
  case 'MedicationRequest':
   return ['draft','active','on-hold','cancelled','completed','entered-in-error','stopped','unknown'].includes(resource.status as string) &&
    ['proposal','plan','order','original-order','reflex-order','filler-order','instance-order','option'].includes(resource.intent as string) &&
    (codeable(resource.medicationCodeableConcept) || (isObject(resource.medicationReference) && typeof resource.medicationReference.reference==='string'));
  case 'Condition': return codeable(resource.code);
  case 'AllergyIntolerance': return codeable(resource.code);
  case 'Encounter':
   return ['planned','arrived','triaged','in-progress','onleave','finished','cancelled','entered-in-error','unknown'].includes(resource.status as string) &&
     isObject(resource.class) && resource.class.system === 'http://terminology.hl7.org/CodeSystem/v3-ActCode' &&
     ['AMB','EMER','IMP','VR','HH'].includes(resource.class.code as string) &&
     Array.isArray(resource.reasonCode) && resource.reasonCode.length > 0 && resource.reasonCode.length <= 10 && resource.reasonCode.every(codeable);
  case 'DocumentReference':
   return ['current','superseded','entered-in-error'].includes(resource.status as string) && inlineDocument(resource);
  default: return false;
 }
}
