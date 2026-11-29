import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { readJsonResponseBounded } from '@lhc/shared/bounded-json';
import { permittedHospitalUrl } from '@lhc/shared/hospital-endpoints';
import { issueRecordToken } from '@lhc/shared/internal-token';
import { fhirPatientReference, isSupportedFhirResource } from '@lhc/shared/fhir';
import { verifyCommitment } from '@lhc/shared/crypto';

type SourceRecord = {
  fhir: unknown; storageMode: string; remoteRecordId: string;
  resourceType: string; recordVersion: number; nonceHex: string; integrityCommitment: string;
};

@Injectable()
export class RecordSourceService {
  async load(record: SourceRecord, hospital: { code: string; baseUrl: string; active: boolean }, localPatientRef: string) {
    if (!hospital.active) throw new ServiceUnavailableException('Source hospital is inactive');
    let resource: unknown = record.fhir;
    if (record.storageMode === 'LEGACY_HOSPITAL') {
      try {
        const token = issueRecordToken({
          hospitalCode: hospital.code, externalRecordId: record.remoteRecordId, localPatientId: localPatientRef,
          resourceType: record.resourceType, version: record.recordVersion,
        }, process.env[`HOSPITAL_${hospital.code.toUpperCase()}_TOKEN_SECRET`] || '');
        const url = permittedHospitalUrl(hospital.code, hospital.baseUrl, `/internal/v1/records/${encodeURIComponent(record.remoteRecordId)}`);
        url.searchParams.set('version', String(record.recordVersion));
        const response = await fetch(url, {
          headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error('Source unavailable');
        resource = await readJsonResponseBounded(response);
      } catch {
        throw new ServiceUnavailableException('Hospital record currently unavailable');
      }
    }
    if (!isSupportedFhirResource(resource) || resource.resourceType !== record.resourceType ||
        resource.id !== record.remoteRecordId || fhirPatientReference(resource) !== `Patient/${localPatientRef}` ||
        !verifyCommitment(resource, record.nonceHex, record.integrityCommitment)) {
      throw new ConflictException('Record integrity validation failed');
    }
    return resource;
  }
}
