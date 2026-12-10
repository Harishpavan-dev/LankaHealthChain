# Midnight consent verification

Verification used fictional patient records, a disposable PostgreSQL database, an isolated Keycloak realm, Mailpit and an isolated Midnight Ledger 9 network. See [Midnight setup](../../MIDNIGHT_SETUP.md) for reproduction.

## Changed files

| Area | Main changes |
| --- | --- |
| NIC registry | `backend/packages/shared/src/nic.ts`, `backend/apps/api/src/modules/patients.*`, and `backend/packages/database/prisma/migrations/202612080022_midnight_consent/migration.sql` |
| Consent, identity and access | `backend/apps/api/src/modules/access.*`, `midnight-consent.service.ts`, `records.service.ts`, `verification.controller.ts`, and the Keycloak guard and provisioning service |
| Chain and delivery | `contracts/midnight/compact/medical-consent.compact`, the Compact compiler script, and `backend/apps/worker/src/{midnight-chain,consent-worker,consent-jobs,consent-email,deploy-midnight}.ts` |
| Workspaces | The doctor, patient, and hospital administrator portal files, their patient lookup and registration components, and the new `/consent-review` route and browser signing module |
| Deployment | The local and EC2 environment templates, Docker Compose profiles, realm generators and EC2 rollout script |
| Tests and API contract | `tests/unit/nic-consent.test.mjs`, the compiled Compact test, `scripts/qa/live-midnight-consent.mjs`, OpenAPI and the generated Postman collection |

## Executed checks

- Applied all 22 Prisma migrations to disposable PostgreSQL databases. Verified NIC alias uniqueness, registration, and masked lookup through authenticated HTTP.
- Passed 166 unit tests. The standard protocol run passed three tests and skipped five opt-in checks.
- Passed the additional Cardano Lace witness, signer, and disposable-database lifecycle checks, a production Next.js build, and the OpenAPI and Postman checks.
- Compiled all four Compact circuits with Compact 0.37.0, including the four proving and verification key pairs. The compiled-circuit test exercised issuer authorization, patient signature validation, scope matching, expiry, duplicate creation, and grant and revoke replay.
- Exercised live Keycloak and Mailpit delivery, token expiry, unrelated-patient denial, rejection, and replay. The demo also prepared and verified Cardano Merkle commitments for the new records.
- Completed the synthetic HTTP journey with a real Midnight grant and revocation. Dr. Anjali received only the approved Northern Hospital record. A different doctor was denied. Arun’s revocation blocked reads immediately and after the transaction finalized. Mailpit captured approval, rejection and revocation outcomes for both parties.

## Midnight transactions

Network ID `undeployed`, running node 2.1.101, indexer 4.4.101, and proof server 9.0.2.

Contract address `8a5417335d7573571d1b1931aad1258364fabc506867c9f44ef6c2d947a9439a`.

| Operation | Finalized transaction hash |
| --- | --- |
| Deploy contract | `cf90de57e088c79f94ed787bcaf5995cec127e2fa29dd02175a283c6e4f789f1` |
| Create opaque request | `3cd37cc60f89dbd84c92cef550e77b451c9086bd4f24f1970f2abc721c4c7f29` |
| Grant consent | `e176077efbf101d40b9c1e51f2c7393eead4d2a2a6d7118f44f2f943f9a615cd` |
| Revoke consent | `d44c1e285ecd17e9c3f060a83bb8f72388d169653c1384ad8b0c95a3658074bc` |

Public Preprod submission requires a Midnight provider project token and a funded relayer with spendable DUST. Gmail delivery requires credentials in the private worker environment and a verified test recipient. EC2 rollout and a new Cardano Preprod submission were outside this local verification. The Next.js production build includes the review route. The automated journey exercised its authenticated API calls and email capability using a test signing key.

<details>
<summary>Full changed-file list</summary>

- `.env.ec2.example`
- `.env.example`
- `.gitignore`
- `MIDNIGHT_SETUP.md`
- `README.md`
- `backend/README.md`
- `backend/apps/api/src/app.module.ts`
- `backend/apps/api/src/main.ts`
- `backend/apps/api/src/modules/access.controller.ts`
- `backend/apps/api/src/modules/access.dto.ts`
- `backend/apps/api/src/modules/access.service.ts`
- `backend/apps/api/src/modules/hospital-admin.controller.ts`
- `backend/apps/api/src/modules/hospital-admin.service.ts`
- `backend/apps/api/src/modules/hospital-operations.controller.ts`
- `backend/apps/api/src/modules/midnight-consent.service.ts`
- `backend/apps/api/src/modules/onboarding.dto.ts`
- `backend/apps/api/src/modules/patients.controller.ts`
- `backend/apps/api/src/modules/patients.service.ts`
- `backend/apps/api/src/modules/records.service.ts`
- `backend/apps/api/src/modules/verification.controller.ts`
- `backend/apps/api/src/security/jwt.guard.ts`
- `backend/apps/api/src/security/keycloak-admin.service.ts`
- `backend/apps/worker/package.json`
- `backend/apps/worker/src/consent-email.ts`
- `backend/apps/worker/src/consent-jobs.ts`
- `backend/apps/worker/src/consent-worker.ts`
- `backend/apps/worker/src/deploy-midnight.ts`
- `backend/apps/worker/src/midnight-chain.ts`
- `backend/apps/worker/test/medical-consent.test.mjs`
- `backend/packages/database/prisma/migrations/202612080022_midnight_consent/migration.sql`
- `backend/packages/database/prisma/schema.prisma`
- `backend/packages/database/prisma/seed.ts`
- `backend/packages/shared/package.json`
- `backend/packages/shared/src/idempotency.ts`
- `backend/packages/shared/src/midnight-consent.ts`
- `backend/packages/shared/src/nic.ts`
- `contracts/midnight/README.md`
- `contracts/midnight/compact/medical-consent.compact`
- `contracts/midnight/scripts/compile.sh`
- `docs/api/lankahealthchain.postman_collection.json`
- `docs/api/openapi.json`
- `docs/api/openapi.yaml`
- `docs/testing/MIDNIGHT_VERIFICATION.md`
- `frontend/next.config.ts`
- `frontend/src/app/consent-review/page.tsx`
- `frontend/src/app/page.tsx`
- `frontend/src/components/consent-review.tsx`
- `frontend/src/components/hospital-operations.tsx`
- `frontend/src/components/local-records.tsx`
- `frontend/src/components/patient-registration.tsx`
- `frontend/src/components/portal.tsx`
- `frontend/src/components/referrals.tsx`
- `frontend/src/lib/consent-device.ts`
- `frontend/src/lib/landing-content.ts`
- `frontend/src/portal-pages/doctor.tsx`
- `frontend/src/portal-pages/hospital-admin.tsx`
- `frontend/src/portal-pages/patient.tsx`
- `infrastructure/docker/compose.app.yml`
- `infrastructure/docker/compose.ec2.yml`
- `infrastructure/docker/compose.midnight.dev.yml`
- `package.json`
- `pnpm-lock.yaml`
- `scripts/deploy/ec2-deploy.sh`
- `scripts/deploy/generate-ec2-realm.mjs`
- `scripts/generate-keycloak-realm.mjs`
- `scripts/qa/live-midnight-consent.mjs`
- `scripts/setup-local.mjs`
- `tests/unit/api-contract.test.mjs`
- `tests/unit/nic-consent.test.mjs`
- `tests/unit/ui-scope.test.mjs`

</details>
