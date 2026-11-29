# LankaHealthChain extended workflow verification

The validation stack used synthetic records, Keycloak, NestJS, PostgreSQL and Docker Compose on loopback ports. The initial branch audit found the original v6 source on `main`; the verified onboarding and clinical changes from the development branch were applied to that source and extended in the same application.

## Build, database and tests

| Command or check | Observed result |
| --- | --- |
| `pnpm build` | All seven workspace builds passed, including NestJS, the anchor worker and the optimized Next.js build. |
| `pnpm typecheck` | Workspace type checks passed. |
| `pnpm test:all` | 151 unit tests, three offline protocol tests and two Postman contract tests passed. OpenAPI matched 84 implemented routes. The opt-in PostgreSQL and Keycloak integration ran separately. |
| `docker compose … build api` | The development image built with the frozen lockfile and Mesh provider installed. |
| `prisma migrate deploy` | The populated test database applied migrations 018, 019 and 020, bringing the Core history to 20. Prisma reported no schema difference. |
| `pnpm db:verify-isolation` | Four database owners connected to their databases. All 12 prohibited cross-database connections were denied. |
| `node --env-file=.env --test tests/integration/hospital-workflows.test.mjs` | Passed real hospital approval and activation, invitation rotation and redemption, clinician license review, multi-hospital membership, duplicate identity handling, clinical revisions and attachments, consent exchange and revocation, referrals, audit cases, research approval and request policy. |
| `node --env-file=.env scripts/qa/live-flow.mjs` and `live-governance.mjs` | Passed legacy adapter exchange, malformed request rejection, scoped operator permissions, audit privacy, and research-grant checks. |
| `node --env-file=.env --test tests/browser/workspaces.test.mjs` | Seven tests passed. All six Keycloak workspaces opened at a 390 px viewport. The browser also submitted and approved a hospital, redeemed its invitation and signed in as the invited administrator. |
| Local readiness smoke | 60 successful HTTP requests at 10 concurrent requests, p95 80 ms for this local run. |
| Cardano operator guard | Invoking the Mesh submission entry point without explicit authorization exited with `Explicit operator authorization is required`. The shell signer passed `bash -n`. |
| Cardano preparation worker | PostgreSQL contained 14 pending Core record inclusion proofs after the synthetic test runs. |
| Compact 0.36.1 | Verified the official Linux tooling archive checksum, then ran `bash contracts/midnight/scripts/compile.sh` in Docker. It exited successfully and produced bindings, ZKIR, and prover and verifier keys for all three circuits. |

The browser suite initially ran before its local Next.js process was listening. The expanded API test initially used the wrong synthetic auditor email. The tests passed after starting the frontend and correcting the fixture login. Mesh package resolution initially failed on a transitive registry request and succeeded on retry. The pinned beta SDK reported an upstream Harmonic Labs crypto peer-range warning. The Compact checks recovered from a missing CA bundle in the container, intermittent GitHub DNS, and Windows line endings on the Bash entry point. Prisma reported its slim-image OpenSSL detection warning and completed generation, migration and schema inspection.

## Deployment gaps

- Cardano prepared and verified Merkle batches offline. The signer accepts operator-approved Cardano CLI or Mesh/Blockfrost transport and persists a stable signed transaction across retries. This environment had no funded Preprod wallet, signing key, synchronized node or Blockfrost Preprod project ID for a confirmed submission.
- Midnight compilation succeeded. Testnet deployment and genuine grant or revocation are pending a funded Preprod wallet, deployment configuration, a patient-controlled witness and proving integration, and backend verification of finalized contract state tied to authenticated consent scope. Production consent-dependent record exchange fails closed. [Midnight deployment guide](https://docs.midnight.network/guides/deploy-and-operate)
- Emergency access requires an approved institutional policy and a separately reviewed implementation. The application has no emergency override. Institutional patient merges and verified contact changes remain governed workflows outside the current patient address editor and registry match review.
- Keycloak serves account settings. Recovery delivery, external authentication telemetry, and managed identity lifecycle integration require deployment configuration and additional acceptance checks. Auditor exports contain redacted, bounded event pages. Database append-only controls protect audit rows, while independent signed audit evidence and automated anomaly detection remain open.
- Research covers expiring synthetic aggregate snapshots and export. Clinical attachment validation checks bounded inline PDF/PNG data and file signatures. Full clinical FHIR profile validation, malware scanning and clinical acceptance remain deployment work.
