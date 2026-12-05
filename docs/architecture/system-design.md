# LankaHealthChain architecture

LankaHealthChain uses one Next.js application and one NestJS API. PostgreSQL holds the hospital registry, global patient profiles, tenant assignments, FHIR revisions, consent, and audit history. Keycloak handles browser authentication and credentials. The existing worker prepares Cardano batches from a PostgreSQL outbox.

```mermaid
flowchart LR
  Staff["Six Next.js workspaces"] -->|OIDC authorization code with PKCE| IdP["Keycloak"]
  Staff -->|REST and bearer token| API["NestJS modular monolith"]
  API -->|Scoped transactions| DB[("Core PostgreSQL")]
  API -->|Confidential provisioning client| IdP
  API -->|Allowlisted signed requests| Legacy["Existing hospital adapters"]
  Legacy --> LegDB[("Existing hospital PostgreSQL databases")]
  Worker["Cardano batch worker"] --> DB
  Worker --> Batches["Private Merkle batch artifacts"]
  Staff <-->|Unsigned transaction and wallet witness| Lace["Lace in operator browser"]
  API -->|Signed transaction and evidence queries| Koios["Koios Preprod API"]
  Koios <-->|Submission and chain data| Cardano["Cardano Preprod"]
```

The NestJS modules share a Prisma client and transaction boundary. Hospitals registered through the API use the Core clinical store. The existing allowlisted adapters continue to serve legacy hospital data. Newly registered patient memberships and subsequent corrections use Core even when the originating hospital has a legacy adapter. Hospital activation and profile changes are data operations.

The implementation order was to preserve the v6 migrations and adapters, apply the reviewed hospital and identity workflows, extend clinical records and referrals, connect patient and governance views, and then test the deployment boundaries. The [verification report](../testing/master-workflow-verification.md) records which workflows ran locally and which depend on public testnet infrastructure.

## Database relationships

```mermaid
erDiagram
  HOSPITAL ||--o{ HOSPITAL_OPERATOR : assigns
  HOSPITAL ||--o| HOSPITAL_APPLICATION : approves
  HOSPITAL ||--o{ DOCTOR : employs
  HOSPITAL ||--o{ DEPARTMENT : contains
  DEPARTMENT o|--o{ DOCTOR : groups
  HOSPITAL ||--o{ PATIENT_IDENTITY_MAP : enrolls
  PATIENT ||--o{ PATIENT_IDENTITY_MAP : visits
  PATIENT ||--o{ MEDICAL_RECORD_INDEX : owns
  HOSPITAL ||--o{ MEDICAL_RECORD_INDEX : originates
  DOCTOR o|--o{ MEDICAL_RECORD_INDEX : authors
  MEDICAL_RECORD_INDEX o|--o{ MEDICAL_RECORD_INDEX : versions
  MEDICAL_RECORD_INDEX ||--o{ RECORD_ANCHOR : anchors
  CARDANO_BATCH o|..o{ RECORD_ANCHOR : groups
  DOCTOR ||--o{ ACCESS_REQUEST : requests
  PATIENT ||--o{ ACCESS_REQUEST : decides
  ACCESS_REQUEST ||--o| CONSENT : grants
  HOSPITAL ||--o{ CONSENT : scopes
  DOCTOR ||--o{ CONSENT : receives
  PATIENT ||--o{ CONSENT : controls
  HOSPITAL o|--o{ ACCOUNT_INVITATION : issues
  MEDICAL_RECORD_INDEX o|--o{ AUDIT_EVENT : references
  PATIENT ||--o{ REFERRAL : decides
  DOCTOR ||--o{ REFERRAL : initiates
  HOSPITAL ||--o{ REFERRAL : routes
  PATIENT ||--o{ PATIENT_NOTIFICATION : receives
  AUDIT_EVENT o|--o{ AUDIT_CASE : supports
```

| Table | Identity and constraints |
| --- | --- |
| `Hospital` | UUID, unique code and optional unique registration number, contact details, and active status. Legacy adapter URLs are deployment-managed. |
| `HospitalOperator`, `Doctor`, `Department` | Keycloak subject binds the login to a membership. Each doctor membership has a UUID and independent status, license review, and specialty. The subject can appear once per hospital. A composite foreign key restricts department assignments to the same hospital. |
| `Patient`, `PatientIdentityMap` | One global patient UUID and optional Keycloak subject. The hospital membership is unique by patient and hospital and carries an opaque local FHIR reference. E.164 phone numbers are indexed contact data and can be shared. |
| `MedicalRecordIndex` | Version 1's UUID is the stable clinical record ID. Later versions have distinct UUIDs and link to version 1. The hospital, FHIR resource ID, and version are unique together. A composite foreign key binds attributed doctors to the record's hospital. Legacy fixtures can have unknown authors. |
| `CardanoBatch`, `RecordAnchor` | The Merkle root is the batch ID. `CardanoBatch` tracks the transaction hash, submission and confirmation state, and retry lease. `RecordAnchor` ties an exact revision to its batch and stores its private inclusion proof. |
| `AccessRequest`, `Consent` | Requests bind doctor, patient, purpose, permitted resource types, and duration. An approval creates at most one consent, with hospital and doctor foreign keys and explicit expiry and revocation. |
| `AccountInvitation` | Stores the SHA-256 digest of a random token, Keycloak subject, scope, expiry, and use or revocation time. Keycloak stores the credential. |
| `AuditEvent`, `AdministrativeAuditEvent`, `OutboxEvent` | Audit history is append-only. Each record version and its Cardano job are committed in the same database transaction for Core writes. |
| `HospitalApplication` | Holds administrator provisioning inputs for a submitted institution. An approved activation provisions the account. Suspension stops access through the existing membership gates. |
| `Referral` | Links the global Patient UUID, sending doctor membership, and destination. A patient shares the coordination entry before a destination clinician with local enrollment can accept or close it. |
| `PatientNotification`, `AuditCase` | Patient-owned notifications carry event kinds. Reports link a patient-owned access event to a redacted auditor case. |
| `ResearchRequest`, `ResearchGrant` | Reviewed proposals issue an expiring aggregate snapshot. Approval counts distinct patients per category and suppresses small groups before saving the snapshot. |
| `NetworkPolicy` | Stores the approval deadline for new record-access requests. Existing deadlines are fixed at creation. |

## Identity and account provisioning

Network Admin registers a hospital with an administrator's email. The API stages a disabled Keycloak account using a confidential service client, assigns the realm role, and persists the hospital and its operator assignment. Hospital Admin can register doctors under an active assignment. Verification and activation grant the doctor clinical access. The legacy flows can still attach previously provisioned subjects.

An authorized operator shares the one-time link with the verified recipient over a private channel. The browser reads the token from the URL fragment and posts it with the new password. The API serializes link replacement and redemption by Keycloak subject, checks expiry and current assignment, and commits consumption after Keycloak accepts the password. A staged account can be retried in the same scope if an earlier PostgreSQL transaction rolled back. Use Keycloak's recovery procedure once setup has completed.

Patient registration searches using submitted demographics. An exact normalized name, birth date, and phone match supports enrollment under the existing UUID after staff verify identity. A shared phone or an exact name and date with a different phone triggers review. The registration API rechecks candidates under PostgreSQL locks and binds a distinct-patient override to the current result. Ambiguous or crowded matches require manual registry review. Legacy profiles without demographics need a separate identity reconciliation process. Staff can issue a portal invitation to the verified email captured during registration.

## Record access and updates

A verified doctor at an active hospital can create and revise authored records for a locally enrolled patient. A doctor who works at multiple hospitals selects the treating membership using `X-Hospital-Id`. The server binds the FHIR patient reference and validates the shape and size of Observation, DiagnosticReport, MedicationRequest, AllergyIntolerance, Condition, Encounter and DocumentReference. Document uploads are limited to inline PDF and PNG data of up to 128 KiB, checked for length and file signatures. A production attachment pipeline requires malware scanning and a full clinical deployment requires profile and terminology validation. [HL7 FHIR R4 references](https://hl7.org/fhir/R4/references.html)

Updates use an expected version and create immutable revisions. Retrying the same explicit FHIR resource ID or the same version update with identical content returns the original write result. An owning patient can read their record revisions. A doctor can read authored local records. The exchange routes require an active scoped consent and recheck the requester's assignment and consent before returning records. Each read verifies the saved commitment and expected patient reference. A revoked grant blocks subsequent exchanges.

Core writes persist FHIR, attribution, audit, and the outbox atomically. For legacy writes the adapter commits separately. The same FHIR ID can reconcile a retry after the remote write succeeded and the Core transaction failed.

## Tenancy and deployment controls

Hospital scope derives from database membership and the authenticated Keycloak subject. Clinical write and local read queries include the hospital and doctor. PostgreSQL enforces referential integrity, audit append-only triggers, uniqueness and lookup indexes. The shared Core database uses application-level tenant isolation. Existing adapter databases retain separate SQL owners and service secrets.

The Next.js workspaces cover Network Admin, Hospital Admin, Doctor, Patient, Security Auditor, and Researcher. The auditor sees de-identified and administrative events. The researcher workspace is limited to approved synthetic aggregate grants. TLS, secret rotation, backups, monitoring, independent access-control review, and clinical validation are prerequisites for deployments handling real records.

## Blockchain deployment status

| Capability | Current behavior | Live verification needed |
| --- | --- | --- |
| Cardano | The worker builds Merkle batches from revision commitments. An allowlisted network admin signs the Mesh transaction with Lace. The API submits through Koios Preprod, retries the same signed bytes, and reconciles depth, metadata, and proofs before marking the batch confirmed. | Sign a synthetic batch with funded Lace, confirm the transaction on Preprod, then verify the exact revision in the Doctor portal. [Cardano operator guide](../../contracts/cardano/README.md) |
| Midnight | The existing Compact prototype derives opaque grant keys from a private witness. The application runs scoped consent in synthetic local-demo mode, and production exchange fails closed. | Compile and deploy the contract, bind the patient-held witness and scope to the authenticated patient, and verify grant and revocation against finalized state before enabling exchange. [Midnight toolchain](https://docs.midnight.network/getting-started/installation) |

Public Cardano metadata contains batch-level data. Record contents, patient identifiers, contacts, and record nonces stay off-chain. The Midnight prototype places opaque keys and grant state on the ledger. Witnesses stay on a trusted patient device in the proposed deployment.
