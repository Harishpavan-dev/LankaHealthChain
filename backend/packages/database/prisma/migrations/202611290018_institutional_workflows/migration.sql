BEGIN;

-- DropIndex
DROP INDEX "Doctor_authSubject_key";

-- AlterTable
ALTER TABLE "Hospital" ADD COLUMN     "operationalStatus" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE';
UPDATE "Hospital" SET "operationalStatus" = 'INACTIVE' WHERE NOT "active";
ALTER TABLE "Hospital" ADD CONSTRAINT "Hospital_operationalStatus_check" CHECK (
  "operationalStatus" IN ('PENDING','APPROVED','REJECTED','ACTIVE','SUSPENDED','INACTIVE')
  AND "active" = ("operationalStatus" = 'ACTIVE')
);

-- AlterTable
ALTER TABLE "Doctor" ADD COLUMN     "departmentId" UUID,
ADD COLUMN     "licenseNumber" VARCHAR(80),
ADD COLUMN     "licenseReviewedAt" TIMESTAMPTZ(3),
ADD COLUMN     "specialty" VARCHAR(120);

-- AlterTable
ALTER TABLE "ResearchGrant" ADD COLUMN     "dataset" JSONB;

-- CreateTable
CREATE TABLE "HospitalApplication" (
    "hospitalId" UUID NOT NULL,
    "adminEmail" VARCHAR(254) NOT NULL,
    "adminFirstName" VARCHAR(59) NOT NULL,
    "adminLastName" VARCHAR(59) NOT NULL,

    CONSTRAINT "HospitalApplication_pkey" PRIMARY KEY ("hospitalId")
);

-- CreateTable
CREATE TABLE "Department" (
    "id" UUID NOT NULL,
    "hospitalId" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Referral" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "sourceHospitalId" UUID NOT NULL,
    "destinationHospitalId" UUID NOT NULL,
    "doctorId" UUID NOT NULL,
    "category" VARCHAR(32) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PATIENT_REVIEW',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatientNotification" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "PatientNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchRequest" (
    "id" UUID NOT NULL,
    "authSubject" TEXT NOT NULL,
    "projectName" VARCHAR(120) NOT NULL,
    "purpose" VARCHAR(500) NOT NULL,
    "authorizationReference" VARCHAR(160),
    "durationDays" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ResearchRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditCase" (
    "id" UUID NOT NULL,
    "patientId" UUID,
    "eventId" UUID,
    "openedBy" TEXT NOT NULL,
    "category" VARCHAR(32) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    "severity" VARCHAR(12) NOT NULL DEFAULT 'MEDIUM',
    "finding" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Department_id_hospitalId_key" ON "Department"("id", "hospitalId");

-- CreateIndex
CREATE UNIQUE INDEX "Department_hospitalId_code_key" ON "Department"("hospitalId", "code");

-- CreateIndex
CREATE INDEX "Referral_patientId_id_idx" ON "Referral"("patientId", "id");

-- CreateIndex
CREATE INDEX "Referral_doctorId_id_idx" ON "Referral"("doctorId", "id");

-- CreateIndex
CREATE INDEX "Referral_destinationHospitalId_status_id_idx" ON "Referral"("destinationHospitalId", "status", "id");

-- CreateIndex
CREATE INDEX "PatientNotification_patientId_createdAt_id_idx" ON "PatientNotification"("patientId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "ResearchRequest_authSubject_id_idx" ON "ResearchRequest"("authSubject", "id");

-- CreateIndex
CREATE INDEX "ResearchRequest_status_id_idx" ON "ResearchRequest"("status", "id");

-- CreateIndex
CREATE INDEX "AuditCase_status_id_idx" ON "AuditCase"("status", "id");

-- CreateIndex
CREATE INDEX "AuditCase_patientId_id_idx" ON "AuditCase"("patientId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AuditCase_patientId_eventId_key" ON "AuditCase"("patientId", "eventId");

-- CreateIndex
CREATE INDEX "Hospital_operationalStatus_id_idx" ON "Hospital"("operationalStatus", "id");

-- CreateIndex
CREATE INDEX "Doctor_departmentId_hospitalId_idx" ON "Doctor"("departmentId", "hospitalId");

-- CreateIndex
CREATE UNIQUE INDEX "Doctor_authSubject_hospitalId_key" ON "Doctor"("authSubject", "hospitalId");

-- AddForeignKey
ALTER TABLE "Doctor" ADD CONSTRAINT "Doctor_departmentId_hospitalId_fkey" FOREIGN KEY ("departmentId", "hospitalId") REFERENCES "Department"("id", "hospitalId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HospitalApplication" ADD CONSTRAINT "HospitalApplication_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_hospitalId_fkey" FOREIGN KEY ("hospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_sourceHospitalId_fkey" FOREIGN KEY ("sourceHospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_destinationHospitalId_fkey" FOREIGN KEY ("destinationHospitalId") REFERENCES "Hospital"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_doctorId_sourceHospitalId_fkey" FOREIGN KEY ("doctorId", "sourceHospitalId") REFERENCES "Doctor"("id", "hospitalId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientNotification" ADD CONSTRAINT "PatientNotification_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditCase" ADD CONSTRAINT "AuditCase_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditCase" ADD CONSTRAINT "AuditCase_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AuditEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_lifecycle_check" CHECK (
  "sourceHospitalId" <> "destinationHospitalId"
  AND "category" IN ('CONSULTATION','FOLLOW_UP','TRANSFER')
  AND "status" IN ('PATIENT_REVIEW','SHARED','DECLINED','ACCEPTED','CLOSED','CANCELLED')
);
ALTER TABLE "ResearchRequest" ADD CONSTRAINT "ResearchRequest_lifecycle_check" CHECK (
  "status" IN ('PENDING','APPROVED','REJECTED') AND "durationDays" BETWEEN 1 AND 180
  AND ("decidedAt" IS NULL) = ("status" = 'PENDING')
);
ALTER TABLE "AuditCase" ADD CONSTRAINT "AuditCase_lifecycle_check" CHECK (
  "status" IN ('OPEN','IN_REVIEW','RESOLVED') AND "severity" IN ('LOW','MEDIUM','HIGH','CRITICAL')
  AND ("status" <> 'RESOLVED' OR "finding" IS NOT NULL)
);
COMMIT;
