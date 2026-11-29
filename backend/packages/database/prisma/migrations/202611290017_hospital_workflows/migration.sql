ALTER TABLE "Hospital"
  ADD COLUMN "registrationNumber" VARCHAR(80),
  ADD COLUMN "addressLine" VARCHAR(240),
  ADD COLUMN "city" VARCHAR(120),
  ADD COLUMN "phoneE164" VARCHAR(16),
  ADD COLUMN "email" VARCHAR(320),
  ADD CONSTRAINT "Hospital_phoneE164_check" CHECK ("phoneE164" IS NULL OR "phoneE164" ~ '^\+[1-9][0-9]{7,14}$');
CREATE UNIQUE INDEX "Hospital_registrationNumber_key" ON "Hospital"("registrationNumber");

ALTER TABLE "Patient" ADD COLUMN "normalizedName" TEXT;
CREATE INDEX "Patient_dateOfBirth_normalizedName_idx" ON "Patient"("dateOfBirth", "normalizedName");
ALTER TABLE "PatientIdentityMap" ADD COLUMN "coreManaged" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "Doctor_id_hospitalId_key" ON "Doctor"("id", "hospitalId");
ALTER TABLE "MedicalRecordIndex" DROP CONSTRAINT "MedicalRecordIndex_doctorId_fkey";
ALTER TABLE "MedicalRecordIndex"
  ADD COLUMN "rootRecordId" UUID,
  ADD CONSTRAINT "MedicalRecordIndex_doctorId_hospitalId_fkey"
    FOREIGN KEY ("doctorId", "hospitalId") REFERENCES "Doctor"("id", "hospitalId")
    ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID,
  ADD CONSTRAINT "MedicalRecordIndex_rootRecordId_fkey"
    FOREIGN KEY ("rootRecordId") REFERENCES "MedicalRecordIndex"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MedicalRecordIndex_core_payload_check" CHECK (
    ("storageMode" = 'LEGACY_HOSPITAL' AND "fhir" IS NULL AND "rootRecordId" IS NULL)
    OR
    ("storageMode" = 'CORE' AND "fhir" IS NOT NULL AND jsonb_typeof("fhir") = 'object'
      AND "doctorId" IS NOT NULL
      AND (("recordVersion" = 1 AND "rootRecordId" IS NULL)
        OR ("recordVersion" > 1 AND "rootRecordId" IS NOT NULL AND "rootRecordId" <> "id")))
  ) NOT VALID;
CREATE INDEX "MedicalRecordIndex_rootRecordId_recordVersion_idx"
  ON "MedicalRecordIndex"("rootRecordId", "recordVersion");

ALTER TABLE "AccountInvitation" ADD COLUMN "revokedAt" TIMESTAMPTZ(3);
