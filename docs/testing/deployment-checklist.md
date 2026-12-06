# Deployment acceptance checklist

- [x] Project dependencies install and all packages compile on the supported toolchain
- [x] Four PostgreSQL databases bootstrap and `pnpm db:verify-isolation` verifies 4 owner connections and 12 cross-database denials
- [x] Core and hospital Prisma migrations apply successfully to fresh PostgreSQL databases
- [x] Seeded 101 fictional patients and 504 synthetic resources across the three hospitals
- [x] Keycloak demo patient, doctor, and admin access tokens verify against JWKS
- [x] All six workspaces sign in through the standalone frontend image and make authenticated API calls
- [x] Network admin `GET /api/v1/admin/dependencies` reports all 3 hospital DB readiness checks. The patient receives 403, and the response omits internal URLs.
- [ ] `GET /api/v1/health` returns 200; Swagger docs are available only in development
- [ ] Wrong doctor, unknown patient, wrong hospital and invalid resource creation fail
- [ ] New Observation created in Venus hospital appears in Arun timeline
- [x] Doctor read before consent is rejected and authorized records return after approval
- [ ] Pending access request older than 24 hours cannot be approved
- [ ] Doctor cursor pagination returns distinct records and rejects cross-patient cursors
- [ ] FHIR R4 AllergyIntolerance uses `patient.reference`; oversized/invalid writes fail
- [ ] Frontend Docker containers receive no database credentials or internal signing keys
- [ ] Alter source FHIR payload; integrity mismatch fails and is logged
- [x] Revocation blocks subsequent doctor reads
- [x] Compiled API refuses `CONSENT_MODE=local-demo` in production
- [x] Local Cardano tests cover Mesh serialization, Lace-format signature validation, PostgreSQL persistence, same-transaction retries, confirmation depth, expiry, and exact-revision proofs.
- [x] Live Koios Preprod reads confirm a spendable output and current fees, and can retrieve indexed transaction evidence. An unsigned Mesh transaction was built using the observed funding and fee data.
- [x] On 6 December 2026, a funded Lace wallet signed a synthetic batch. Koios confirmed [the Preprod transaction](https://preprod.cardanoscan.io/transaction/7b033f135736bb743855ec1fe77eeeacc6639c72ce1f1d68e35e58087e82ee9f?tab=metadata) in block `5495905`.
- [x] Indexed label `1900` matched batch root `6a40ab657d75f036cda62405e9a1264ea58ac1f5bd6fed7bd8ad808cc76488e7` and count `1`. The authenticated Doctor verification API returned `cardanoStatus: CONFIRMED` and `onchainVerified: true` for the synthetic Encounter revision. [Funded-wallet procedure](../../contracts/cardano/README.md#run-a-funded-wallet-smoke-test)
- [x] Compact 0.36.1 generates prover and verifier keys for all three consent circuits. Local simulation covers grant, wrong scope, wrong witness, duplicate grant and revocation.
- [x] Proof server 9.0.2 generates proofs for synthetic grant, verification and revocation on loopback.
- [ ] Deploy the Midnight Ledger 9 contract and confirm lifecycle transactions on testnet with a wallet
- [ ] Testnet proof is bound to scoped consent and current revocation state; no bypass of backend RBAC
- [x] Loopback k6 readiness smoke passed 80 requests at 10 concurrent clients. P50 was 46 ms and P95 was 150 ms for this local run.
- [ ] Test failover and replay-cache behavior under replicas
- [ ] Independent security/privacy review and clinical/authority approval BEFORE any real patient data

Checked items describe verification on the isolated synthetic stack. See the [release verification report](RELEASE_VERIFICATION_0.13.md).
