BEGIN;

CREATE TABLE "CardanoBatch" (
    "root" VARCHAR(64) PRIMARY KEY CHECK ("root" ~ '^[0-9a-f]{64}$'),
    "recordCount" INTEGER NOT NULL CHECK ("recordCount" BETWEEN 1 AND 10000),
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED')),
    "txHash" VARCHAR(64) CHECK ("txHash" ~ '^[0-9a-f]{64}$'),
    "unsignedTx" TEXT,
    "signedTx" TEXT,
    "draftOwner" TEXT,
    "inputRef" TEXT,
    "paymentKeyHash" VARCHAR(56),
    "expiresSlot" INTEGER,
    "submittedAt" TIMESTAMPTZ(3),
    "confirmedAt" TIMESTAMPTZ(3),
    "confirmationBlock" VARCHAR(64) CHECK ("confirmationBlock" ~ '^[0-9a-f]{64}$'),
    "checkedAt" TIMESTAMPTZ(3),
    "nextCheckAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorCode" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT cardano_batch_submitted_hash CHECK ("status" NOT IN ('SUBMITTED', 'CONFIRMED') OR "txHash" IS NOT NULL),
    CONSTRAINT cardano_batch_confirmation_evidence CHECK ("status" <> 'CONFIRMED' OR ("confirmedAt" IS NOT NULL AND "confirmationBlock" IS NOT NULL))
);

CREATE UNIQUE INDEX "CardanoBatch_txHash_key" ON "CardanoBatch" ("txHash");
CREATE UNIQUE INDEX "CardanoBatch_inputRef_key" ON "CardanoBatch" ("inputRef");
CREATE INDEX "CardanoBatch_status_nextCheckAt_idx" ON "CardanoBatch" ("status", "nextCheckAt");
CREATE INDEX "CardanoBatch_createdAt_root_idx" ON "CardanoBatch" ("createdAt" DESC, "root" DESC);

ALTER TABLE "RecordAnchor"
    DROP CONSTRAINT record_anchor_event_status_allowed,
    ADD CONSTRAINT record_anchor_event_status_allowed CHECK ("status" IN ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED'));
ALTER TABLE "MedicalRecordIndex"
    DROP CONSTRAINT record_anchor_status_allowed,
    ADD CONSTRAINT record_anchor_status_allowed CHECK ("anchorStatus" IN ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED'));

-- Existing prepared proofs and legacy submissions remain usable. Reconcile
-- legacy hashes against Preprod before displaying them as confirmed.
WITH grouped AS (
    SELECT "batchId" AS root, COUNT(*)::integer AS count, MIN("createdAt") AS created,
           MIN(lower("cardanoTxHash")) FILTER (WHERE "cardanoTxHash" ~* '^[0-9a-f]{64}$') AS hash,
           COUNT(DISTINCT lower("cardanoTxHash")) AS hashes,
           COUNT(*) FILTER (WHERE "cardanoTxHash" IS NOT NULL AND "cardanoTxHash" !~* '^[0-9a-f]{64}$') AS invalid
    FROM "RecordAnchor"
    WHERE "batchId" ~ '^[0-9a-f]{64}$'
    GROUP BY "batchId" HAVING COUNT(*) <= 10000
), legacy AS (
    SELECT *, COUNT(*) OVER (PARTITION BY hash) AS uses FROM grouped
)
INSERT INTO "CardanoBatch" ("root", "recordCount", "createdAt", "txHash", "status", "errorCode")
SELECT root, count, created,
       CASE WHEN invalid = 0 AND hashes = 1 AND uses = 1 THEN hash END,
       CASE WHEN invalid > 0 OR hashes > 1 OR (hash IS NOT NULL AND uses > 1) THEN 'FAILED'
            WHEN hash IS NULL THEN 'PENDING' ELSE 'SUBMITTED' END,
       CASE WHEN invalid > 0 OR hashes > 1 OR (hash IS NOT NULL AND uses > 1) THEN 'LEGACY_HASH_CONFLICT' END
FROM legacy;

UPDATE "RecordAnchor" a SET "status" = b."status", "cardanoTxHash" = b."txHash"
FROM "CardanoBatch" b WHERE a."batchId" = b."root";

UPDATE "MedicalRecordIndex" r SET "anchorStatus" = state.status FROM (
    SELECT "recordIndexId", CASE WHEN bool_or("status" = 'SUBMITTED') THEN 'SUBMITTED'
        WHEN bool_or("status" = 'PENDING') THEN 'PENDING' ELSE 'FAILED' END AS status
    FROM "RecordAnchor" WHERE "batchId" IN (SELECT "root" FROM "CardanoBatch") GROUP BY "recordIndexId"
) state WHERE r.id = state."recordIndexId";

-- Any remaining legacy confirmations did not have a usable batch reference.
UPDATE "RecordAnchor" SET "status" = 'FAILED' WHERE "status" = 'CONFIRMED';
UPDATE "MedicalRecordIndex" SET "anchorStatus" = 'FAILED' WHERE "anchorStatus" = 'CONFIRMED';

COMMIT;
