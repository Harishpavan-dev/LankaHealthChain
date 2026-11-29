> API v1 includes hospital and clinician onboarding, account setup, patient registration, record revisions, consent exchange, and existing governance operations.

# HTTP API v1 – Developer documentation

**This documentation covers all currently implemented endpoints in the synthetic-data-only LankaHealthChain prototype.** It is not a production FHIR R4 conformance statement. The machine-readable **canonical API contract** is [`openapi.json`](openapi.json), with [`openapi.yaml`](openapi.yaml) as a readable copy.

## Base URL, health and Swagger

- Demo base URL: `http://localhost:3000/api/v1` (loopback-only)
- Swagger UI (development): `http://localhost:3000/api/docs` (serves this version-controlled contract, not a separately drifting auto-generated description)
- Liveness: `GET /health` (process only; not DB availability)
- Readiness: `GET /health/ready` (Core PostgreSQL query; 503 if unavailable)
- Versioning: URI version `/api/v1`; future breaking changes use `/api/v2`.
- Public routes are `GET /health`, `GET /health/ready` and `POST /account-setup`. The setup route requires a valid one-time token in its JSON body and is rate-limited. Other routes require `Authorization: Bearer <OIDC access token>`.

## Authentication / authorization

- Local Keycloak realm: `lankahealthchain`; audience: `lhc-api`; signature verified with Keycloak JWKS.
- Role enforcement: `patient`, `doctor`, `network_admin`, `hospital_admin`, `security_auditor` or `researcher`; verified doctor status is checked in Core PostgreSQL.
- Doctor accesses require patient-approved *local-demo* consent scoped to doctor, hospital, patient, purpose, resource type and expiry.
- `LOCAL_DEMO_NOT_MIDNIGHT` is **not** a zero-knowledge proof. Real Midnight verification has not been integrated.
- Patient identifiers in request paths, returned on-chain metadata and logs must never reveal actual identities. Use only synthetic data here.

## API conventions

- `Content-Type: application/json` for POST bodies. Optional `Idempotency-Key: <8-128 char key>` on `POST /access-requests`, unique for each doctor's intended request; a retry with the same key and same body returns the same request. A changed body with that key returns 409.
- 201: successful POST; 200: successful GET; 400: invalid inputs; 401: unauthenticated; 403: unauthorized/consent; 404: not found; 409: state/integrity conflict; 429: rate limit; 503: unavailable dependency.
- Every Core response has a fresh `X-Request-ID` header; error bodies include `requestId`.
- API responses include `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- List compatibility endpoints without `/page` return at most 100 entries; `/page` endpoints return `{ "items": [...], "nextCursor": null | "uuid" }` with `limit` default 25, max 100. Cursor must belong to the authorized patient.
- HTTP errors never expose SQL credentials or stack traces.
- Use `POST /records` with the **same explicit FHIR resource `id` and content** when retrying a timed-out create. A conflicting retry is rejected; a missing Core index after a Hospital success requires operator reconciliation.

## Main workflow

Register hospitals at `/admin/hospitals` and provision clinicians under `/hospital-admin/hospitals/{code}/doctor-invitations`. Patient searches are POST requests so submitted demographics stay out of URLs. Use the authenticated doctor's `/patients/search` and `/patients` endpoints or their hospital-admin equivalents. The registration body must include `identityVerified: true`.

Doctors list their latest authored revisions through `GET /records/local?patientId=…` and open a record through `GET /records/local/{id}`. `PATCH /records/{id}` takes the current `expectedVersion` and new FHIR resource and creates a distinct revision. Patients read an owned revision through `GET /patients/me/records/{id}`.

1. Verified doctor creates `POST /access-requests` (pending, 24-hour approval deadline).
2. Patient reads `GET /patients/me/access-requests` and approves `POST /access-requests/{id}/approve`.
3. Doctor fetches `GET /access-requests/{id}/records/page?limit=25`; Core verifies current consent, retrieves FHIR data from the owning Hospital API and checks the saved local commitment.
4. Patient revokes `POST /consents/{id}/revoke`. Subsequent doctor access is denied; already downloaded files cannot be recalled.
5. Patient verifies `GET /records/{id}/verification`. **A local matching hash does not establish a Cardano transaction; onchainVerified remains false until testnet evidence is confirmed.**

Read the [authorization matrix](authorization-matrix.md), [copyable request examples](examples.md), [architecture overview](../architecture/system-design.md) and [internal hospital API](hospital-internal.md) and [migrations guide](../database/migrations.md).

## Scope and guarantees

The three hospitals are simulated integrations, not real healthcare institution deployments. The minimal FHIR subset is not a certified validator. Do not upload real medical data, do not expose the Docker demo publicly, and do not treat this implementation as clinically validated.

Run `node scripts/qa/verify-openapi.mjs` to check every implemented NestJS endpoint has a matching operation and that OpenAPI references and security requirements are valid. This is **static contract QA**, not a live HTTP test.

Swagger UI development route `/api/docs` now serves the version-controlled `openapi.json`. It is not enabled for production mode. 

## v0.7 additional history pagination

Two cursor-based routes avoid a silent 100-row cap for long-lived records:

- `GET /api/v1/access-requests/mine/page?limit=25&cursor=<last-id>` — verified doctor only; the cursor must belong to that doctor.
- `GET /api/v1/patients/me/consents/page?limit=25&cursor=<last-id>` — patient only; the cursor must belong to that patient.

Both respond `{ "items": [...], "nextCursor": "uuid-or-null" }`. A null cursor means no more pages. Limits must be integers between 1 and 100. On invalid or cross-principal cursors the API responds 400, without exposing another person's history. Use `docs/api/openapi.json` as the source of truth.

The internal hospital service now also supports `GET /health/ready` which checks a live PostgreSQL query. It is not a public patient-data endpoint.

## Postman Collection

The version-controlled [Postman collection](lankahealthchain.postman_collection.json) contains 84 requests generated from the canonical API specification. Populate credentials and invitation tokens only in your local test environment. Clear sensitive values before exporting.

Doctor requests can pass `X-Hospital-Id` from `GET /doctors/me/hospitals`. The header selects an eligible membership, which the API checks against Keycloak subject, clinician verification, and active hospital status. The selection is required when more than one membership is eligible.

The hospital application lifecycle uses `POST /admin/hospitals` and `PATCH /admin/hospitals/{id}/lifecycle`. The first approved activation returns the setup invitation. Referrals have separate patient and hospital transitions. Audit case endpoints return redacted evidence, and research approval issues an expiring snapshot of suppressed synthetic counts.

Regenerate after API contract changes with `pnpm docs:postman`. The unit suite asserts exact operation parity and deterministic output.

## v0.8 operations and recovery

`GET /api/v1/admin/dependencies` requires the network-admin role. It probes
only operator-pinned hospital readiness endpoints with a three-second timeout
and strict 2 KiB response limit. A failed/missing source reports `unavailable`
or `disabled`; internal hostnames and patient information are never returned.

Cardano batch preparation now commits proof rows before writing private files.
Subsequent worker invocations regenerate missing files from complete committed
Merkle proofs. This remains an OFFLINE preparation tool: **no Cardano
transaction is signed or submitted automatically**.

Core and Hospital DB migrations add demo-specific FHIR identifier/record
constraints. Do not use the minimal demo FHIR validator for clinical work.

## Background worker and operational status (v0.10)

The API supports `GET /api/v1/admin/worker-status` (network administrator only).
It returns counters, heartbeat timestamps and a generic error code, **never patient
records, private proof files, signing keys or hospital secrets**. A heartbeat
indicates the *offline preparation process* is running, not that a Cardano
transaction has reached Preprod. The worker needs `WORKER_POLL_MS` (5–600 seconds;
default 15 seconds) for both worker and API process so stale-health detection
uses the same cadence.

The transaction outbox now has `nextAttemptAt`, `deadLetteredAt`, and
`lastErrorCode`. Missing record references become dead-letter entries so they
never block healthy records. Transient failures cause the worker to retry
with bounded exponential backoff. Operator investigation is required before
replaying dead-letter work. The service **never signs transactions**.

## Deployment configuration (v0.11.0)

All real runtime endpoints and ports come from `.env`, not source code. In particular, `CORS_ORIGINS`, `PORT`, `HOSPITAL_*_PORT`, `HOSPITAL_*_INTERNAL_URL`, `OIDC_ISSUER`, `OIDC_JWKS_INTERNAL_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_OIDC_URL`, and `CARDANO_METADATA_API_BASE_URL` are configurable. The Swagger `servers` entry remains a **documentation-only local demonstration example** and is not an application runtime default. The Postman `baseUrl` variable should be changed to match your authorized test environment.

Keycloak demo account passwords and six redirect origins are generated into private runtime data via `node scripts/setup-local.mjs`. No production login or clinical proof integration is implied.
