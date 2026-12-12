<div align="center">

# LankaHealthChain

### Healthcare interoperability with verifiable records and patient-controlled consent

## 🚀 [Live Demo → https://13.202.85.161/](https://13.202.85.161/)

## 🎥 [Watch the LankaHealthChain Demonstration Video on YouTube](https://youtu.be/REPLACE_WITH_YOUR_YOUTUBE_VIDEO_ID)

> **Demonstration video coming soon:** We are currently preparing the project demonstration video and will publish it on YouTube before the submission deadline. Until then, you can explore the live application using the demo login credentials provided with the project. We have designed the live demo with a story-driven walkthrough to help you follow the patient and doctor journeys and understand the platform's key workflows. You can also explore the working Cardano Preprod transactions and verify on-chain record integrity directly through the application.

**Version 0.13.0** · **Apache-2.0** · **Synthetic data only**

Next.js · NestJS · PostgreSQL · Keycloak · Cardano Preprod · Midnight

[Quick start](#quick-start) · [Architecture](#architecture) · [Cardano](#cardano-record-integrity) · [Midnight](#midnight-scoped-consent) · [Verification](#verification-status) · [Documentation](#documentation)

</div>

---

> [!IMPORTANT]
> This release supports **synthetic records only**. See the [verification report](docs/testing/RELEASE_VERIFICATION_0.13.md) for the checks completed and the [acceptance checklist](docs/testing/deployment-checklist.md) for the remaining clinical deployment requirements.

## Overview

LankaHealthChain answers two questions about a medical record:

| | ⛓️ Cardano Preprod | 🌘 Midnight |
| :--- | :--- | :--- |
| **Question** | Does this exact record revision match a commitment in a confirmed batch? | Can a patient prove that a scoped consent grant is active? |
| **Used in** | Doctor and Patient integrity screens, the preparation worker, and Koios Preprod submission and verification | A Ledger 9 Compact contract that verifies patient-signed decisions, with a consent worker that handles SMTP and relays proof-backed transactions ([setup](MIDNIGHT_SETUP.md)) |
| **Status** | Manual Lace and automatic signing both confirmed on Preprod | Compiled, simulated and proven locally; testnet deployment pending |

## Start here

| Step | Read |
| :---: | :--- |
| 1 | [English Installation Guide](docs/installation-guide.md) |
| 2 | [Architecture and database relationships](docs/architecture/system-design.md) and [project structure](docs/project-structure.md) |
| 3 | [Run the local Docker demo](#quick-start) with unique generated credentials |
| 4 | [API documentation](docs/api/README.md) and [current verification status](docs/testing/RELEASE_VERIFICATION_0.13.md) |
| 5 | [Extended workflow verification](docs/testing/master-workflow-verification.md): hospital lifecycle, multi-hospital clinician, browser and blockchain checks |

## Quick start

> [!WARNING]
> **Local development only.** The Compose setup uses development services (`Keycloak start-dev`, Next.js dev server) and localhost-bound ports. Do **not** deploy this configuration to the Internet.

**Prerequisites:** Node.js 22.22.3+ (Node 22), Docker with Compose, and Internet access for the first build. On Windows, Docker Desktop with the WSL2 backend is recommended.

```shell
# Run at the repository root
node scripts/setup-local.mjs

docker compose --env-file .env -f infrastructure/docker/compose.yml -f infrastructure/docker/compose.app.yml up -d --build

docker compose --env-file .env -f infrastructure/docker/compose.yml -f infrastructure/docker/compose.app.yml ps
```

| Entry point | URL |
| :--- | :--- |
| Patient | `http://localhost:3001/patient` |
| Doctor | `http://localhost:3001/doctor` |
| Admin | `http://localhost:3001/admin` |
| API docs (development only) | `http://localhost:3000/api/docs` |

The setup script creates **unique private passwords** in `.env` and a **generated Keycloak import** under `private/`. Never push either to GitHub. The [installation guide](docs/installation-guide.md) covers all six routes, role usernames, migration checks, troubleshooting and PowerShell commands.

## Architecture

The Core API is a **modular monolith**. Hospitals and staff are registered from the role workspaces, and the same patient ID is used across hospital enrollments. New hospitals store versioned FHIR records in Core PostgreSQL, existing hospital adapters serve legacy datasets, and the Cardano worker prepares integrity proofs from the outbox.

### Portals

| Role workspace | Next.js source | Path |
| :--- | :--- | :--- |
| Patient | `frontend/src/app/patient` | `/patient` |
| Doctor | `frontend/src/app/doctor` | `/doctor` |
| Network Admin | `frontend/src/app/admin` | `/admin` |
| Hospital Admin | `frontend/src/app/hospital-admin` | `/hospital-admin` |
| Security Auditor | `frontend/src/app/auditor` | `/auditor` |
| Researcher | `frontend/src/app/researcher` | `/researcher` |

### Backend services

| Component | Folder | Purpose |
| :--- | :--- | :--- |
| Core API | `backend/apps/api` | NestJS, OIDC/RBAC, records, scoped consent |
| Hospital simulator | `backend/apps/hospital-simulator` | One reusable API, three separate database deployments |
| Background worker | `backend/apps/worker` | PostgreSQL outbox, offline Merkle batch, retry and monitoring |
| Core database package | `backend/packages/database` | Core Prisma schema, migrations and seed |
| Hospital database package | `backend/packages/hospital-database` | Hospital Prisma schema and migrations |
| Shared server utilities | `backend/packages/shared` | Validation, cryptography, FHIR, access policy |

<details>
<summary><b>Project layout</b></summary>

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

Frontend and backend are separate **folders within one monorepo**, not separate repositories. Shared pnpm workspace configuration stays at the root, giving one dependency graph and consistent CI checks.

</details>

## Cardano record integrity

**Flow:** Doctor saves a revision → Worker batches private commitments → Admin signs with Lace, or the dedicated signer signs automatically → API submits via Koios Preprod → Doctor or patient verifies the revision

### How it works

**1. Save.** When a doctor saves or corrects a record, the Core API computes a SHA-256 commitment from the FHIR revision and a private random nonce. The record index and an outbox job are saved in one database transaction. Correcting a synthetic lab result from `120` to `125` creates a new revision with its own commitment and proof.
→ [Record creation and revision service](backend/apps/api/src/modules/create-record.service.ts)

**2. Batch.** The worker combines queued commitments into a Merkle tree. The Merkle root is the batch ID, and each `RecordAnchor` stores the proof connecting its revision to that root. `CardanoBatch` tracks the root, record count, transaction hash, and submission and confirmation state.
→ [Batch engine](backend/apps/worker/src/anchor-engine.ts) · [Prisma schema](backend/packages/database/prisma/schema.prisma)

**3. Sign.** Mesh builds the transaction using Koios Preprod funding and fee data. A Network Admin signs with Lace (**Cardano Preprod → Sign and submit with Lace**), or the dedicated signer handles pending batches automatically. Both send a signature witness to the API, which validates it, saves the signed bytes and submits through Koios. Retries reuse the same signed transaction.
→ [Admin batch screen](frontend/src/components/cardano-batches.tsx) · [Transaction builder](backend/apps/api/src/modules/cardano-transaction.ts) · [Submission service](backend/apps/api/src/modules/cardano.service.ts)

**4. Verify.** A doctor selects **Verify integrity** in **Your clinical records**; a patient selects **Verify Cardano** in their timeline. The API checks the revision's commitment and Merkle proof against the confirmed on-chain batch, and the explorer link opens the public Preprod transaction.
→ [Doctor UI](frontend/src/components/cardano-integrity.tsx) · [Patient timeline](frontend/src/portal-pages/patient.tsx) · [Verification endpoint](backend/apps/api/src/modules/verification.controller.ts)

> [!NOTE]
> **Public metadata.** Cardano label `1900` contains only `v`, `alg`, `root` and `count`. Reports, patient and doctor identities, record IDs, nonces, individual commitments and inclusion proofs stay off-chain. The signed transaction returns the funding amount to the same address after the test ADA fee. See the [Merkle and metadata format](backend/packages/shared/src/merkle.ts).

### Batch status

| Status | Meaning |
| :--- | :--- |
| **Pending** | A batch is ready for an authorized wallet signature. |
| **Submitted** | The API accepted the witness and queued the signed transaction. The Admin view shows when provider acknowledgement is still pending. |
| **Confirmed** | Preprod shows the transaction at a depth of at least three blocks, including its own. Metadata and complete batch proofs match. |
| **Failed** | The batch shows a reason, such as an expired transaction or metadata mismatch. An expired transaction can be prepared and signed again. |
| **Verified** | A live check matched the saved revision's commitment and proof to the confirmed batch. The API returns `onchainVerified: true`. |

<details>
<summary><b>Automatic batch signing</b></summary>

1. **Fund the project wallet.** Send test ADA to the dedicated Preprod address. The signer needs an ADA-only output of at least 2 tADA. The operator's personal Lace wallet remains available for manual signing.
2. **Scope the service account.** The signer authenticates with a confidential Keycloak client. Its `cardano_operator` role and allowlisted subject grant access to the batch endpoints. Private keys belong to the signer process, outside source control. See the [signer process](backend/apps/api/src/cardano-signer.ts).
3. **Validate before signing.** The signer rebuilds the expected transaction from the funding input, batch root, record count and validity window. It signs only on an exact match, returns change to the project wallet and stays within the fee ceiling. See [draft validation](backend/apps/api/src/modules/cardano-signer-wallet.ts).
4. **Confirm.** Koios indexes the submission. The API checks depth, metadata and Merkle proofs before marking the batch **Confirmed**.

Use `CARDANO_NETWORK=preprod` and `CARDANO_PROVIDER=koios`. The public Koios API works with `KOIOS_PREPROD_API_TOKEN` unset. The native signer runs separately from the API and worker.
→ [Manual wallet setup](contracts/cardano/README.md#configure-an-operator) · [Automatic signer setup](contracts/cardano/README.md#automatic-preprod-signing)

</details>

## Midnight scoped consent

### Consent workflow in the app

| Step | What happens |
| :--- | :--- |
| **Doctor asks** | For a cross-hospital read, the doctor submits the patient, purpose, FHIR types and access duration. The API ties the request to the verified doctor and hospital assignment. |
| **Patient decides** | In `/patient`, the patient approves or rejects, or revokes later. Approval starts the duration and writes the scoped grant and audit event to PostgreSQL. |
| **API checks every read** | Assignment, patient, source and receiving hospitals, purpose, resource type, expiry and revocation. With `CONSENT_MODE=midnight`, it also reads the grant at the finalized Midnight head. Production rejects the synthetic `local-demo` mode. |

**Example:** a patient approves a 60-minute request for `DiagnosticReport` for a follow-up. The approved doctor can read that type while the grant is active. Revocation or expiry blocks later reads.

→ [Doctor workspace](frontend/src/portal-pages/doctor.tsx) · [Patient workspace](frontend/src/portal-pages/patient.tsx) · [Access request service](backend/apps/api/src/modules/access.service.ts) · [Consent API](docs/api/endpoints.md) · [Record access checks](backend/apps/api/src/modules/records.service.ts) · [Midnight setup](MIDNIGHT_SETUP.md)

### Contract and local proofs

The Ledger 9 Compact prototype derives a pseudorandom grant key from a patient-held secret, the contract context and a scope commitment. The `activeGrants` map records the key and a boolean state. The secret is a private witness designed to remain on a trusted patient device; the medical report and patient identity stay off the ledger.

| Circuit | Purpose |
| :--- | :--- |
| `grantConsent` | Derives the scoped key and activates the grant. Rejects a duplicate active grant. |
| `verifyConsent` | Uses the private witness and scope to check that the grant is active. |
| `revokeConsent` | Derives the same key and marks an active grant revoked. |

The local build produced proving and verification material for all three circuits, and the local proof server generated grant, verification and revocation proofs for synthetic inputs. The landing page illustrates both blockchain workflows.

→ [Compact contract](contracts/midnight/compact/medical-consent.compact) · [Build and proof guide](contracts/midnight/README.md) · [Browser Merkle exhibit](frontend/src/components/landing/merkle-explorer.tsx) · [Consent simulation](frontend/src/components/landing/interactive-exhibits.tsx)

## Verification status

### Deployment readiness

| Technology | Completed | Remaining acceptance test |
| :--- | :--- | :--- |
| ⛓️ **Cardano** | Local protocol tests; live Preprod confirmation for manual Lace and automatic signing | Repeat funded-wallet and revision checks on the target deployment |
| 🌘 **Midnight** | Compact compilation, local contract simulation, loopback proof generation | Deploy to testnet, connect the patient wallet, and bind proof verification and current revocation state to each consent-dependent read |

### Live Preprod results

Completed on **6 December 2026** using the local app and synthetic records.

| Test | Result | Evidence |
| :--- | :--- | :--- |
| Manual Lace signing | Koios confirmed one synthetic Encounter batch. The Doctor verification API returned `onchainVerified: true`. | [Transaction](https://preprod.cardanoscan.io/transaction/7b033f135736bb743855ec1fe77eeeacc6639c72ce1f1d68e35e58087e82ee9f?tab=metadata) |
| Project wallet funding | The faucet transferred 10,000 tADA to the signer wallet. Koios reported the funding output. | [Transaction](https://preprod.cardanoscan.io/transaction/400f67952af7944ec1faaded6621eb2ed73ab88bec6073dc20f3151135bf6b45) |
| Automatic signing | The Keycloak service account authorized the batch and the wallet signed without a Lace prompt. Status **Confirmed**; all **four** revision proofs matched the on-chain root. | [Transaction](https://preprod.cardanoscan.io/transaction/5c076270add6c97cd105408b3c76d05789519d118ecd51afbe76487df8339f5d?tab=metadata) |

These results cover the local app and Cardano Preprod. The target deployment still needs its own funded-wallet acceptance test and managed signing-key setup. See the [deployment checklist](docs/testing/deployment-checklist.md).

## Quality checks

**Source-level**

```shell
node scripts/qa/config-audit.mjs
node --experimental-strip-types --test tests/unit/*.test.mjs
node --experimental-strip-types --test tests/integration/*.test.mjs
node scripts/qa/verify-openapi.mjs
```

**Full install and build** (requires matching Node and pnpm versions and online dependencies)

```shell
corepack enable
corepack prepare pnpm@10.18.0 --activate
pnpm install --frozen-lockfile
# Export the four required NEXT_PUBLIC_* build variables from the installation guide
pnpm build
pnpm check:syntax
```

Follow the [installation guide](docs/installation-guide.md) to run the synthetic stack and test record writes.

## Documentation

| Guide | Covers |
| :--- | :--- |
| [Installation and Local Demo](docs/installation-guide.md) | Requirements, setup, six logins, Docker, tests, troubleshooting |
| [Project Structure](docs/project-structure.md) | Every top-level folder and workspace package |
| [Frontend README](frontend/README.md) | Next.js app, six routes, public browser configuration |
| [Backend README](backend/README.md) | API, hospital simulators, preparation worker |
| [OpenAPI Contract](docs/api/openapi.yaml) | Source-documented `/api/v1` operations |
| [API Usage](docs/api/README.md) | Authentication, authorization matrix, Postman |
| [Database Migrations](docs/database/migrations.md) | Core and hospital schema histories |
| [Background Processing](docs/architecture/background-processing.md) | Outbox, locking, retry lifecycle |
| [Deployment Checklist](docs/testing/deployment-checklist.md) | Live tests required before deployment claims |
| [v0.13.0 Verification Report](docs/testing/RELEASE_VERIFICATION_0.13.md) | Checks performed and known limitations |

## Privacy and security boundaries

- **No real patient information** is included or permitted in this development environment.
- Medical records stay in the Core clinical store or the originating legacy hospital database. Public Cardano transactions carry batch metadata only.
- Backend authorization is rechecked before accessing scoped records. Synthetic `local-demo` consent is not a production replacement for verified blockchain consent.
- The worker prepares Merkle commitments offline and needs no wallet signing keys.
- Browser applications must not receive server secrets. Provider endpoints, browser origins and hospital URLs are configurable through environment variables.
- Real deployment requires TLS, secure identity infrastructure, backup and restore testing, monitoring, live blockchain integration, and independent clinical, privacy and security approval.

---

<div align="center">

Licensed under [Apache-2.0](LICENSE) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

</div>