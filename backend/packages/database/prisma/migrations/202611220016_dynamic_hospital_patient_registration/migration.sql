-- Dynamic hospital onboarding, staff-assisted patient registration, record
-- attribution, and one-time account invitations. All changes are additive so
-- the existing 15 core migrations and seeded synthetic data remain valid.

-- Hospital registry: registration is a data operation, never a migration.
ALTER TABLE "Hospital" ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Hospital" ALTER COLUMN "baseUrl" SET DEFAULT '';
CREATE INDEX "Hospital_active_idx" ON "Hospital"("active");
ALTER TABLE "Hospital" ADD CONSTRAINT "Hospital_code_shape_check"
  CHECK ("code" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Patient demographics. Phone is contact/search data, deliberately not unique.
ALTER TABLE "Patient" ALTER COLUMN "authSubject" DROP NOT NULL;
ALTER TABLE "Patient"
  ADD COLUMN "givenName" VARCHAR(120),
  ADD COLUMN "familyName" VARCHAR(120),
  ADD COLUMN "dateOfBirth" DATE,
  ADD COLUMN "phoneE164" VARCHAR(16),
  ADD COLUMN "email" VARCHAR(320),
  ADD COLUMN "gender" VARCHAR(16),
  ADD COLUMN "addressLine" VARCHAR(240),
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_phoneE164_check"
  CHECK ("phoneE164" IS NULL OR "phoneE164" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_dateOfBirth_check"
  CHECK ("dateOfBirth" IS NULL OR "dateOfBirth" <= CURRENT_DATE);
CREATE INDEX "Patient_phoneE164_idx" ON "Patient"("phoneE164");
CREATE INDEX "Patient_familyName_givenName_dateOfBirth_idx" ON "Patient"("familyName", "givenName", "dateOfBirth");
CREATE INDEX "Patient_displayName_idx" ON "Patient"("displayName");
CREATE INDEX "Patient_email_idx" ON "Patient"("email");

-- Doctor lifecycle metadata and account email.
ALTER TABLE "Doctor"
  ADD COLUMN "email" VARCHAR(320),
  ADD COLUMN "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Doctor_hospitalId_active_verified_idx" ON "Doctor"("hospitalId", "active", "verified");
CREATE INDEX "Doctor_email_idx" ON "Doctor"("email");

-- Records now support a core clinical store for hospitals that do not have a
-- legacy hospital database/API. Existing rows remain LEGACY_HOSPITAL with a
-- null fhir payload and are still read through the signed hospital API.
ALTER TABLE "MedicalRecordIndex"
  ADD COLUMN "doctorId" UUID,
  ADD COLUMN "fhir" JSONB,
  ADD COLUMN "storageMode" TEXT NOT NULL DEFAULT 'LEGACY_HOSPITAL',
  ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "MedicalRecordIndex" ADD CONSTRAINT "MedicalRecordIndex_storageMode_check"
  CHECK ("storageMode" IN ('LEGACY_HOSPITAL', 'CORE'));
ALTER TABLE "MedicalRecordIndex" ADD CONSTRAINT "MedicalRecordIndex_doctorId_fkey"
  FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
CREATE INDEX "MedicalRecordIndex_doctorId_createdAt_idx" ON "MedicalRecordIndex"("doctorId", "createdAt" DESC);
CREATE INDEX "MedicalRecordIndex_hospitalId_patientId_createdAt_idx" ON "MedicalRecordIndex"("hospitalId", "patientId", "createdAt" DESC);

-- Audit attribution: who acted, at which hospital, for which doctor.
ALTER TABLE "AuditEvent"
  ADD COLUMN "hospitalId" UUID,
  ADD COLUMN "doctorId" UUID;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_hospitalId_fkey"
  FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_doctorId_fkey"
  FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_recordIndexId_fkey"
  FOREIGN KEY ("recordIndexId") REFERENCES "MedicalRecordIndex"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
CREATE INDEX "AuditEvent_hospitalId_createdAt_id_idx" ON "AuditEvent"("hospitalId", "createdAt" DESC, "id" DESC);
CREATE INDEX "AuditEvent_doctorId_createdAt_idx" ON "AuditEvent"("doctorId", "createdAt" DESC);

-- Consent now has explicit doctor and hospital foreign keys.
ALTER TABLE "Consent" ADD CONSTRAINT "Consent_doctorId_fkey"
  FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Consent" ADD CONSTRAINT "Consent_hospitalId_fkey"
  FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
CREATE INDEX "Consent_hospitalId_status_expiresAt_idx" ON "Consent"("hospitalId", "status", "expiresAt");

-- One-time account setup links. Only a SHA-256 token hash is persisted.
CREATE TABLE "AccountInvitation" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tokenHash" VARCHAR(64) NOT NULL,
  "authSubject" VARCHAR(128) NOT NULL,
  "email" VARCHAR(320),
  "role" VARCHAR(32) NOT NULL,
  "hospitalId" UUID,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "usedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdBy" VARCHAR(128) NOT NULL,
  CONSTRAINT "AccountInvitation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AccountInvitation_role_check" CHECK ("role" IN ('hospital_admin', 'doctor', 'patient')),
  CONSTRAINT "AccountInvitation_expiry_check" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "AccountInvitation_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AccountInvitation_tokenHash_key" ON "AccountInvitation"("tokenHash");
CREATE INDEX "AccountInvitation_expiresAt_idx" ON "AccountInvitation"("expiresAt");
CREATE INDEX "AccountInvitation_authSubject_idx" ON "AccountInvitation"("authSubject");
CREATE INDEX "AccountInvitation_hospitalId_createdAt_idx" ON "AccountInvitation"("hospitalId", "createdAt" DESC);
