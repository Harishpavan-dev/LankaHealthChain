-- Existing patient UUIDs, hospital mappings, and Cardano anchors remain linked.
-- NICs require documented verification. No identifier is inferred from legacy rows.
ALTER TABLE "Patient" ADD COLUMN "nicFamilyIndex" VARCHAR(64),
  ADD COLUMN "consentPublicKey" VARCHAR(64);
CREATE UNIQUE INDEX "Patient_nicFamilyIndex_key" ON "Patient"("nicFamilyIndex");

CREATE TABLE "PatientNic" (
  "lookupIndex" VARCHAR(64) PRIMARY KEY,
  "patientId" UUID NOT NULL REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "format" VARCHAR(3) NOT NULL CHECK ("format" IN ('OLD', 'NEW')),
  "ciphertext" TEXT NOT NULL,
  "masked" VARCHAR(16) NOT NULL,
  "verifiedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedBy" TEXT NOT NULL
);
CREATE UNIQUE INDEX "PatientNic_patientId_format_key" ON "PatientNic"("patientId", "format");

ALTER TABLE "AccessRequest"
  ADD COLUMN "sourceHospitalId" UUID REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "midnightKey" VARCHAR(64),
  ADD COLUMN "scopeNonce" VARCHAR(64),
  ADD COLUMN "emailStatus" VARCHAR(24),
  ADD COLUMN "emailQueuedAt" TIMESTAMPTZ(3),
  ADD COLUMN "emailCount" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "AccessRequest_midnightKey_key" ON "AccessRequest"("midnightKey");
CREATE INDEX "AccessRequest_sourceHospitalId_status_decisionDeadlineAt_idx"
  ON "AccessRequest"("sourceHospitalId", "status", "decisionDeadlineAt");

CREATE TABLE "ConsentEmailToken" (
  "tokenHash" VARCHAR(64) PRIMARY KEY,
  "requestId" UUID NOT NULL REFERENCES "AccessRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "deliveryId" UUID NOT NULL UNIQUE,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "usedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "ConsentEmailToken_requestId_idx" ON "ConsentEmailToken"("requestId");
CREATE INDEX "ConsentEmailToken_expiresAt_idx" ON "ConsentEmailToken"("expiresAt");

ALTER TABLE "Consent"
  ADD COLUMN "midnightScope" VARCHAR(64),
  ADD COLUMN "midnightCreateRef" TEXT,
  ADD COLUMN "midnightRevokeRef" TEXT,
  ADD COLUMN "midnightGrantTxId" VARCHAR(66),
  ADD COLUMN "midnightCreateTxId" VARCHAR(66),
  ADD COLUMN "midnightRevokeTxId" VARCHAR(66),
  ADD COLUMN "midnightGrantSentAt" TIMESTAMPTZ(3),
  ADD COLUMN "midnightCreateSentAt" TIMESTAMPTZ(3),
  ADD COLUMN "midnightRevokeSentAt" TIMESTAMPTZ(3),
  ADD COLUMN "midnightPatientKey" VARCHAR(64);

ALTER TABLE "AccessRequest" DROP CONSTRAINT access_status_allowed,
  ADD CONSTRAINT access_status_allowed CHECK ("status" IN
    ('PENDING', 'CONFIRMING', 'APPROVED', 'REJECTED', 'REVOKING', 'REVOKED', 'REVOKE_FAILED', 'EXPIRED', 'FAILED'));
ALTER TABLE "Consent" DROP CONSTRAINT consent_status_allowed,
  ADD CONSTRAINT consent_status_allowed CHECK ("status" IN
    ('CONFIRMING', 'ACTIVE', 'REVOKING', 'REVOKED', 'REVOKE_FAILED', 'EXPIRED', 'FAILED'));
