# Database migrations

The Core database stores the onboarding and clinical workflows. The three existing adapters keep independent PostgreSQL databases and migration histories. The Core API reaches legacy stores through their authenticated HTTP adapters. For a Core-only local project, apply the Core migration history once.

## Core migration history

| Version | Purpose |
|---|---|
| `202611220001_init` | Hospital, patient, doctor, record-index and consent foundation |
| `202611220002_constraints` | Initial CHECK and uniqueness constraints |
| `202611220003_hardening` | Identity mapping and provenance hardening |
| `202611220004_anchor_lookup` | Randomized commitment lookup |
| `202611220005_outbox_idempotency` | Durable outbox and deduplicated jobs |
| `202611220006_append_only_audit` | Audit append-only trigger |
| `202611220007_query_indexes` | Record/request query indexes |
| `202611220008_request_expiration` | Consent approval request deadline |
| `202611220009_stable_pagination_indexes` | Stable owner-scoped cursor pagination |
| `202611220010_access_request_idempotency` | Doctor + client key uniqueness |
| `202611220011_history_pagination_indexes` | History keyset query indexes |
| `202611220012_clinical_locator_constraints` | Synthetic record locator validation |
| `202611220013_anchor_batch_lookup` | Prepared anchor batch recovery indexes |
| `202611220014_institutional_governance` | Scoped operators, audit, synthetic research grants |
| `202611220015_background_worker_monitoring` | Scheduled retries, dead-letter tracking, worker heartbeat |
| `202611220016_dynamic_hospital_patient_registration` | Demographics, indexed E.164 contacts, record attribution and hashed account invitations |
| `202611290017_hospital_workflows` | Hospital profile, normalized-name matching, Core memberships and revisions, hospital-scoped author foreign key and invitation rotation |
| `202611290018_institutional_workflows` | Backfill operational hospital status, add lifecycle records, doctor membership uniqueness, departments and referrals, patient notifications, research requests and investigation cases |
| `202611290019_fhir_consultations_documents` | Permit Core-only Encounter and DocumentReference resources with the existing record UUID and revision relationships |
| `202611290020_network_policy` | Singleton settings for the decision window of new access requests |

## Hospital migration history

| Version | Purpose |
|---|---|
| `202611220001_init` | Local clinical FHIR subset table |
| `202611220002_durable_replay` | Shared service-token nonce replay ledger |
| `202611220003_clinical_record_constraints` | Record envelope and id validation |

## Apply to a disposable local synthetic stack

```bash
set -a; . ./.env; set +a
corepack enable
corepack prepare pnpm@10.18.0 --activate
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm db:verify-isolation
```

Or use the Docker Compose `migrate-and-seed` initialization job. The four DB owners and bootstrap admin must remain isolated. Verify all four histories and run live-stack E2E before claiming DB completion. Do not use `prisma db push` to bypass migrations, rewrite already-applied migration files, or delete existing PostgreSQL volumes without a backup.

Adding a hospital uses a registry transaction. Legacy consent and audit relations use forward-compatible foreign keys that enforce new writes. Check legacy data integrity before validating those constraints on a deployed database. Run `prisma migrate status` and a Prisma schema diff after an upgrade.
