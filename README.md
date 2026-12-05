# LankaHealthChain v0.13.0

**Healthcare interoperability with Next.js, NestJS, PostgreSQL, and Keycloak**

> This release supports synthetic records. See the [verification report](docs/testing/RELEASE_VERIFICATION_0.13.md) for the checks completed and the [acceptance checklist](docs/testing/deployment-checklist.md) for the remaining clinical deployment requirements.

## Start here

1. Read the **[English Installation Guide](docs/installation-guide.md)**.
2. Review the **[Architecture and database relationships](docs/architecture/system-design.md)** and [project structure](docs/project-structure.md).
3. Run the local Docker demo with unique generated credentials (commands below).
4. See the [API documentation](docs/api/README.md) and [current verification status](docs/testing/RELEASE_VERIFICATION_0.13.md).
5. See the [extended workflow verification report](docs/testing/master-workflow-verification.md) for the hospital lifecycle, multi-hospital clinician, browser, and blockchain checks.

## Easy-to-understand project layout

```text
LankaHealthChain/
├── frontend/                   # One Next.js App Router application
│   ├── src/app/                # Six role routes + landing page
│   ├── src/portal-pages/       # Migrated clinical dashboards
│   └── src/lib/auth.ts         # Keycloak PKCE + authenticated API client
├── backend/
│   ├── apps/api/               # NestJS API (/api/v1)
│   ├── apps/hospital-simulator/# Three isolated hospital deployments
│   ├── apps/worker/            # Cardano Merkle batch preparation
│   └── packages/               # Prisma databases + shared domain code
├── contracts/                  # Cardano tools + Midnight draft contract
├── infrastructure/             # Local Docker, Keycloak, PostgreSQL
├── docs/                       # English technical documentation
├── scripts/                    # Setup, migrations, quality checks
├── tests/                      # Unit, protocol, synthetic integration
├── .env.example
├── pnpm-workspace.yaml
└── package.json
```

Frontend and backend are separate **folders within one monorepo**, not separate repositories. Shared pnpm workspace configuration remains at the root, allowing one dependency graph and consistent CI checks.

### Portals

| Role workspace | Next.js source | URL path |
| --- | --- | --- |
| Patient | `frontend/src/app/patient` | `/patient` |
| Doctor | `frontend/src/app/doctor` | `/doctor` |
| Network Admin | `frontend/src/app/admin` | `/admin` |
| Hospital Admin | `frontend/src/app/hospital-admin` | `/hospital-admin` |
| Security Auditor | `frontend/src/app/auditor` | `/auditor` |
| Researcher | `frontend/src/app/researcher` | `/researcher` |

### Backend services

| Component | Folder | Purpose |
| --- | --- | --- |
| Core API | `backend/apps/api` | NestJS, OIDC/RBAC, records, scoped consent |
| Hospital simulator | `backend/apps/hospital-simulator` | One reusable API, three separate database deployments |
| Background worker | `backend/apps/worker` | PostgreSQL outbox, offline Merkle batch/retry/monitoring |
| Core database package | `backend/packages/database` | Core Prisma schema, migrations and seed |
| Hospital database package | `backend/packages/hospital-database` | Hospital Prisma schema and migrations |
| Server shared utilities | `backend/packages/shared` | Validation, cryptography, FHIR, access policy |

The Core API is a modular monolith. Register hospitals and staff from the role workspaces, and use the same patient ID across hospital enrollments. New hospitals store versioned FHIR records in Core PostgreSQL. The existing hospital adapters serve legacy datasets, and the Cardano worker prepares integrity proofs from the outbox.

## 🔗 Cardano and Midnight in LankaHealthChain

| Technology | What it answers | Where it is used today |
| --- | --- | --- |
| ⛓️ **Cardano Preprod** | Does this exact record revision match a commitment included in a confirmed batch? | Doctor and Patient integrity screens, Network Admin batch signing, the PostgreSQL preparation worker, and Koios Preprod submission and verification. The funded-wallet acceptance test is pending. |
| 🌘 **Midnight** | Can a patient prove that a scoped consent grant is active? | The Compact contract prototype and local proof tests. The app's Doctor and Patient consent screens use PostgreSQL in `local-demo` mode. Testnet deployment, wallet integration, and API proof verification are pending. |

### ⛓️ Cardano Preprod · Record integrity

```mermaid
flowchart LR
  Record["Doctor saves a revision"] --> Worker["Worker batches private commitments"]
  Worker --> Lace["Authorized admin signs with Lace"]
  Lace --> Koios["API submits via Koios Preprod"]
  Koios --> Verify["Doctor or patient verifies the revision"]
```

1. **🩺 Doctor saves or corrects a record.** The Core API computes a SHA-256 commitment from the FHIR revision and a private random nonce. It saves the record index and an outbox job in the same database transaction. For example, correcting a synthetic lab result from `120` to `125` creates a new revision with a separate commitment. Each revision keeps its own identity and proof. [Record creation and revision service](backend/apps/api/src/modules/create-record.service.ts)
2. **🧮 The worker prepares the batch.** It combines queued commitments into a Merkle tree. The Merkle root is the batch ID, and each `RecordAnchor` stores the proof that connects its exact revision to that root. `CardanoBatch` tracks the root, record count, transaction hash, and submission and confirmation state. [Batch engine](backend/apps/worker/src/anchor-engine.ts) · [Prisma schema](backend/packages/database/prisma/schema.prisma)
3. **🔑 Network Admin signs through Lace.** In `/admin`, open **Cardano Preprod → Refresh batches → Sign and submit with Lace**. The account needs the Keycloak `network_admin` role and its subject must be in `CARDANO_OPERATOR_SUBJECTS`. Mesh builds the transaction using Koios Preprod funding and fee data. Lace signs it locally. The API validates the witness, then sends the signed bytes to Koios. Retries reuse the same transaction. [Admin batch screen](frontend/src/components/cardano-batches.tsx) · [Transaction builder](backend/apps/api/src/modules/cardano-transaction.ts) · [Submission service](backend/apps/api/src/modules/cardano.service.ts)
4. **🔍 Doctor or Patient verifies an exact revision.** The Doctor opens the saved record in **Your clinical records** and selects **Verify integrity**. The Patient can select **Verify Cardano** beside a record in their timeline. The API checks the authorized revision's commitment and Merkle proof against the confirmed on-chain batch. The explorer link opens the public Preprod transaction. [Doctor verification UI](frontend/src/components/cardano-integrity.tsx) · [Patient timeline](frontend/src/portal-pages/patient.tsx) · [Verification endpoint](backend/apps/api/src/modules/verification.controller.ts)

**Public metadata.** Cardano label `1900` contains `v`, `alg`, `root`, and `count`. Reports, patient and doctor identities, record IDs, nonces, commitments, and inclusion proofs remain off-chain. Lace keeps the wallet private key. The signed transaction returns the funding amount to the same address after the test ADA fee. [Merkle and metadata format](backend/packages/shared/src/merkle.ts)

| Status in the app | What happened |
| --- | --- |
| **Pending** | A batch is ready for an authorized wallet signature. |
| **Submitted** | The API accepted the witness and queued the signed transaction. The Admin view indicates when provider acknowledgement is still pending. |
| **Confirmed** | Preprod shows the transaction at a depth of at least three blocks, including its own block. The metadata and complete batch proofs match. |
| **Failed** | The batch shows a reason, such as an expired transaction or a metadata mismatch. An expired transaction can be prepared and signed again. |
| **Verified** | A live check matched the exact saved revision's commitment and proof to the confirmed on-chain batch. The API returns `onchainVerified: true`. |

**Run it.** Use `CARDANO_NETWORK=preprod`, `CARDANO_PROVIDER=koios`, and `CARDANO_METADATA_API_BASE_URL=https://preprod.koios.rest/api/v1`. Koios public access works with `KOIOS_PREPROD_API_TOKEN` unset. The operator uses a funded Lace Preprod wallet with at least one ADA-only output of 2 tADA. Follow the guide to apply the Core migration and verify the first synthetic batch. [Cardano operator guide](contracts/cardano/README.md)

### 🌘 Midnight · Scoped consent

#### 🏥 Consent workflow in the app today

1. **Doctor asks.** For a cross-hospital read, the Doctor submits an access request with the patient, purpose, requested FHIR types, and access duration. The API ties the request to the verified doctor and hospital assignment. [Doctor workspace](frontend/src/portal-pages/doctor.tsx) · [Access request service](backend/apps/api/src/modules/access.service.ts)
2. **Patient decides.** In `/patient`, the patient can approve or reject the request, or revoke an active consent later. Approval starts the requested access duration and writes the scoped grant and audit event to PostgreSQL. [Patient workspace](frontend/src/portal-pages/patient.tsx) · [Consent API](docs/api/endpoints.md)
3. **The API checks each read.** It checks the doctor's assignment, patient, hospital, purpose, permitted resource type, expiry, and revocation. These consent decisions run in `CONSENT_MODE=local-demo` and are labeled `LOCAL_DEMO_NOT_MIDNIGHT`. Production rejects `local-demo`, and consent-dependent exchange is unavailable until a live verifier is configured. [Record access checks](backend/apps/api/src/modules/records.service.ts) · [Production startup guard](backend/apps/api/src/main.ts)

For example, a patient can approve a 60-minute request for `DiagnosticReport` for a follow-up. The approved doctor can read that type while the grant is active. Revocation or expiry blocks subsequent reads under that grant.

#### 🧪 Midnight contract and local proofs

The Ledger 9 Compact prototype derives a pseudorandom grant key from a patient-held secret, the contract context, and a scope commitment. The `activeGrants` map records the derived key and a boolean grant state. The patient secret is a private witness designed to remain on a trusted patient device. The medical report and patient identity stay outside the ledger. [Compact contract](contracts/midnight/compact/medical-consent.compact)

| Circuit | Purpose in the prototype |
| --- | --- |
| `grantConsent` | Derives the scoped key and sets the grant to active. Rejects a duplicate active grant. |
| `verifyConsent` | Uses the private witness and scope to derive the key and check that the grant is active. |
| `revokeConsent` | Derives the same key and sets an active grant to revoked. |

The local build produced proving and verification material for all three circuits. The local proof server generated grant, verification, and revocation proofs for synthetic inputs. The landing page illustrates both blockchain workflows, including a browser Merkle demonstration and a consent simulation. [Midnight build and proof guide](contracts/midnight/README.md) · [Browser Merkle exhibit](frontend/src/components/landing/merkle-explorer.tsx) · [Local consent simulation](frontend/src/components/landing/interactive-exhibits.tsx) · [Verification checklist](docs/testing/deployment-checklist.md)

#### 📋 Live testnet evidence still required

| Technology | Checks completed | Remaining acceptance test |
| --- | --- | --- |
| ⛓️ Cardano | Local Mesh, signature, PostgreSQL, retry, confirmation-depth, and Merkle proof tests. Live Koios reads for the funding output, fees, and indexed transaction evidence. | Approve a synthetic batch with funded Lace, capture the confirmed Preprod transaction hash, then verify the report revision in the Doctor portal. |
| 🌘 Midnight | Compact compilation, local contract simulation, and loopback proof generation. | Deploy the Compact contract to testnet, connect the patient wallet, and bind proof verification and current revocation state to each authenticated consent-dependent read. |

See the [deployment acceptance checklist](docs/testing/deployment-checklist.md) for the verification record and the steps required to complete both testnet workflows.

## Quick start — local development only

Prerequisites: **Node.js 22.22.3+ (Node 22), Docker with Compose, Internet access** for first build. Docker Desktop with WSL2 backend is recommended on Windows.

```shell
# Run these commands at the repository root.
node scripts/setup-local.mjs

docker compose --env-file .env -f infrastructure/docker/compose.yml -f infrastructure/docker/compose.app.yml up -d --build

docker compose --env-file .env -f infrastructure/docker/compose.yml -f infrastructure/docker/compose.app.yml ps
```

The setup script creates **unique private local passwords** in `.env` and a **private generated Keycloak import** under `private/`. Neither should be pushed to GitHub. Default entry points are `http://localhost:3001/patient` (Patient), `/doctor` (Doctor), `/admin` (Admin), and `http://localhost:3000/api/docs` (development-only API docs). See the installation guide for the six routes, role usernames, migration checks, troubleshooting and PowerShell commands.

The Docker Compose setup uses development-only services (`Keycloak start-dev`, Next.js dev server) and localhost-bound ports. **Do not deploy this Compose configuration directly to the Internet.**

## Documentation

- [Installation and Local Demo Guide](docs/installation-guide.md) — Requirements, setup, six logins, Docker, tests and troubleshooting.
- [Project Structure](docs/project-structure.md) — Responsibilities of every top-level folder and workspace package.
- [Frontend README](frontend/README.md) — One Next.js app, six routes and public browser configuration.
- [Backend README](backend/README.md) — API, hospital simulators and preparation worker.
- [OpenAPI Contract](docs/api/openapi.yaml) — Source-documented `/api/v1` operations.
- [API Usage](docs/api/README.md) — Authentication, authorization matrix and Postman.
- [Database Migration Guide](docs/database/migrations.md) — Core and hospital schema histories.
- [Background Processing Architecture](docs/architecture/background-processing.md) — Outbox, locking and retry lifecycle.
- [Deployment Acceptance Checklist](docs/testing/deployment-checklist.md) — Live tests required before deployment claims.
- [v0.13.0 Verification Report](docs/testing/RELEASE_VERIFICATION_0.13.md) — Checks performed and known limitations.

## Source-level quality checks

```shell
node scripts/qa/config-audit.mjs
node --experimental-strip-types --test tests/unit/*.test.mjs
node --experimental-strip-types --test tests/integration/*.test.mjs
node scripts/qa/verify-openapi.mjs
```

Full installation/build checks (requires matching Node and pnpm versions and online dependencies):

```shell
corepack enable
corepack prepare pnpm@10.18.0 --activate
pnpm install --frozen-lockfile
# Export the four required NEXT_PUBLIC_* build variables from the installation guide.
pnpm build
pnpm check:syntax
```

Follow the [installation guide](docs/installation-guide.md) to run the synthetic stack and test record writes.

## Privacy and development boundaries

- **No real patient information** is included or permitted in this development environment.
- Medical records stay in the Core clinical store or the originating legacy hospital database. Public Cardano transactions carry batch metadata only.
- Backend authorization is rechecked before accessing scoped records; synthetic `local-demo` consent is not a production replacement for verified blockchain consent.
- The worker prepares Merkle commitments offline and does not require wallet signing keys.
- Browser applications must not receive server secrets. All provider endpoints, browser origins and hospital URLs are configurable through environment variables.
- Real deployment requires TLS, secure identity infrastructure, backup/restore testing, monitoring, live blockchain integration, and independent clinical/privacy/security approval.

License: Apache-2.0; see [`LICENSE`](LICENSE), [`SECURITY.md`](SECURITY.md), and [`CONTRIBUTING.md`](CONTRIBUTING.md).
