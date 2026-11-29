BEGIN;
ALTER TABLE "MedicalRecordIndex" DROP CONSTRAINT "MedicalRecordIndex_resourceType_demo_check";
ALTER TABLE "MedicalRecordIndex" ADD CONSTRAINT "MedicalRecordIndex_resourceType_check"
  CHECK ("resourceType" IN ('Observation','DiagnosticReport','MedicationRequest','AllergyIntolerance','Condition')
    OR ("storageMode" = 'CORE' AND "resourceType" IN ('Encounter','DocumentReference')));
COMMIT;
