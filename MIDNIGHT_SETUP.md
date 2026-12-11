# Midnight consent setup

LankaHealthChain uses Keycloak for patient and clinician identity, PostgreSQL for request details, and Midnight Ledger 9 for consent authorization. Cardano continues to verify record integrity. Use fictional records on the local network and public testnets.

## 1. Compile and test the contract

Use Node.js 22.22.3 or newer, the repository’s pnpm version, and the official Compact CLI. On Windows, use WSL or a Linux container for the compiler. The verified version set for this repository is Compact 0.37.0, Compact runtime 0.22.0, Midnight.js 6.0.0, Wallet SDK 2.0.1, and proof server 9.0.2.

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm --filter @lhc/shared build
pnpm --filter @lhc/database build
pnpm --filter @lhc/api build
pnpm --filter @lhc/worker build
compact update 0.37.0
pnpm contracts:midnight:compile
pnpm contracts:midnight:test
pnpm test
pnpm test:protocol
```

Full compilation writes bindings, an integrity manifest, ZKIR, and proving and verification keys to `backend/apps/worker/managed/medical-consent`. Keep the complete bundle together and mount it read-only in the worker. The Ed25519 grant and revoke circuits each produced a proving key of about 289 MB. The local grant proof took about 104 seconds, and the prover used over 3 GiB of RAM. Allow for this workload when sizing EC2 or use a dedicated private prover. The official SRS distribution must be reachable during the initial compile and prover setup. [Compact installation](https://docs.midnight.network/getting-started/installation)

## 2. Configure the network and relayer

1. Choose `preprod` or use the isolated Ledger 9 network below. Set `MIDNIGHT_NETWORK`, `MIDNIGHT_RPC_HTTP`, `MIDNIGHT_RPC_WS`, `MIDNIGHT_INDEXER_HTTP` and `MIDNIGHT_INDEXER_WS`. For Preprod, configure a Midnight Blockfrost project token in the RPC and indexer URLs. Keep these URLs in the worker’s private environment. [Official network endpoints](https://docs.midnight.network/relnotes/network)
2. Start proof server 9.0.2 on a private network reachable from the worker. Set `MIDNIGHT_PROOF_URL`. The EC2 `midnight` Compose profile includes this service without a published port.
3. Generate independent 32-byte hex secrets for `MIDNIGHT_ISSUER_SECRET`, `MIDNIGHT_WALLET_SEED`, and `MIDNIGHT_VERIFIER_TOKEN`. Keep the wallet seed and issuer secret in the worker’s secret store. An operator who already controls a funded relayer can use the existing relayer seed specific to the chosen Midnight network.
4. Load the private environment into the operator shell. Get the relayer address, fund it, and register NIGHT for DUST. Allow time for DUST to become spendable. [Funding a Midnight wallet](https://docs.midnight.network/guides/acquire-tokens)

   ```sh
   pnpm --filter @lhc/worker midnight address
   pnpm --filter @lhc/worker midnight register-dust
   pnpm --filter @lhc/worker midnight deploy
   pnpm --filter @lhc/worker midnight confirm <deployment-transaction-id>
   ```

5. Set `MIDNIGHT_CONTRACT_ADDRESS` to the deployment’s address once the confirmation returns `ok: true`. Share the same address and verifier token with the API. Set `MIDNIGHT_VERIFIER_URL` to the worker’s private service origin. The API only accepts consent after the verifier reads the configured contract at the node’s finalized head. A missing or stale RPC/indexer response denies cross-hospital access.

The deployment command creates and discards a one-time contract maintenance key. To replace circuit code, deploy a new contract and obtain new consent for outstanding scopes before switching addresses. Plan this separately from application updates.

## 3. Configure identity and SMTP

1. Generate distinct 32-byte hex values for `NIC_LOOKUP_KEY` and `NIC_ENCRYPTION_KEY`. Store and back them up independently. The registry uses HMAC lookups and AES-256-GCM encryption. Changing either key requires a coordinated registry migration.
2. Keep the existing PostgreSQL UUIDs and hospital enrollment mappings. Apply the committed migrations. For patients without an NIC, hospital administrators can open the patient directory, select an existing record, and verify the identity document and birth date. An alternate old or new NIC is searchable after an authorized person verifies it. Resolve inconsistent evidence before enrolling a second hospital. The [Sri Lankan Department for Registration of Persons](https://drp.gov.lk/en/faq.php) documents the old number printed on the new card.
3. Add a confidential Keycloak client called `lhc-consent-email` or set `CONSENT_KEYCLOAK_CLIENT_ID` to the chosen name. Enable service accounts, disable browser and direct-access grants, and assign the service account `realm-management/view-users`. Set `CONSENT_KEYCLOAK_CLIENT_SECRET` and `CONSENT_KEYCLOAK_ISSUER`. On an existing realm, configure this client in Keycloak. The realm generators include it when the secret is configured on a new realm.
4. Configure Keycloak email verification and SMTP in the realm as needed. A patient’s Keycloak email must be verified and match the address registered in the patient registry. Enable the email scope on the browser client so the JWT includes `email` and `email_verified`. The worker independently checks Keycloak’s current email status before sending.
5. Set `CONSENT_APPROVAL_ORIGIN` to the public HTTPS frontend origin. The browser route is `/consent-review`. Generate a separate `CONSENT_EMAIL_TOKEN_KEY` of 32 random bytes in hex. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM` in the worker’s secret configuration. The default 465 uses implicit TLS. Set `SMTP_IMPLICIT_TLS=false` for a STARTTLS port such as 587.

For Gmail, use `smtp.gmail.com`, your full Gmail address as `SMTP_USERNAME`, and an app password as `SMTP_PASSWORD`. Use the account or an authorized sender alias for `SMTP_FROM`. Put credentials in the private deployment environment. Gmail credentials do not need to be shared in chat. Amazon SES works with its region’s SMTP endpoint, an SMTP credential, and an approved sender. Disable link tracking for consent emails and keep request bodies and tokens out of proxy logs. [Gmail SMTP settings](https://support.google.com/mail/answer/7104828) [Google app passwords](https://support.google.com/accounts/answer/185833)

## 4. Deploy on EC2

1. On the EC2 host, compile the full Compact bundle or place a verified build at `backend/apps/worker/managed/medical-consent`. The setup script can compile on the host if Compact 0.37.0 is installed.
2. Run `bash scripts/deploy/setup-midnight-ec2.sh` from the project root on EC2. Choose `preview` when prompted. Preview uses the public RPC and indexer endpoints from the official network guide and does not need a Blockfrost token. The script creates a dedicated worker relayer seed in the private `.env.ec2` if one is missing.
3. The script prints the relayer's `mn_addr_preview1...` address. Send test tNIGHT from Lace to **that address** (the tDUST in your Lace wallet belongs to Lace and does not pay the EC2 relayer's fees). Once the funds arrive, return to the EC2 terminal and continue; the script registers the relayer's NIGHT for DUST, deploys the contract, confirms it, saves the contract address, and deploys the Midnight profile.
4. Keep `.env.ec2` and its generated wallet seed private. The script prompts for Gmail SMTP credentials without echoing the password. Test email in a designated synthetic mailbox, then verify grant and revocation on Preview. Do not use real patient records.

To target Preprod instead, select `preprod` and provide working Preprod RPC/indexer endpoints with a valid provider token. Do not reuse the Preview wallet's funds or contract address on Preprod. For public HTTPS deployment, set the public Keycloak issuer and HTTPS `OIDC_JWKS_URL` and `KEYCLOAK_INTERNAL_ISSUER` as appropriate; keep the verifier and proof server on the private container network.

Existing synthetic local consent remains usable with `CONSENT_MODE=local-demo` in a non-production deployment. Existing demonstration grants must be reissued for Midnight because they lack a patient signature and ledger transaction. The migrations retain their history.

## 5. Run the fictional Arun scenario

Start a clean isolated Ledger 9 network with the official node, indexer and prover. Set a disposable random `MIDNIGHT_LOCAL_INDEXER_SECRET`.

```sh
docker compose -p lhc-midnight-dev -f infrastructure/docker/compose.midnight.dev.yml up -d
```

Configure `MIDNIGHT_NETWORK=undeployed`, RPC at `http://127.0.0.1:9944` and `ws://127.0.0.1:9944`, indexer at `http://127.0.0.1:8088/api/v4/graphql` and `ws://127.0.0.1:8088/api/v4/graphql/ws`, and prover at `http://127.0.0.1:6300`. The local chain includes a public development wallet with seed consisting of 63 zeroes followed by `1`. This seed belongs only on the isolated development network. Follow section 2 to deploy and confirm the contract.

For the automatic HTTP scenario, use a disposable PostgreSQL database with a name ending in `_synthetic`, a separate loopback Keycloak instance, and Mailpit on loopback. Configure the local API and worker with the same private test environment. Set `CONSENT_MODE=midnight`, `LHC_ACCEPT_SYNTHETIC_WRITE=YES`, `LHC_SMOKE_API`, `LHC_MIDNIGHT_MAILPIT`, and a disposable `LHC_SYNTHETIC_PASSWORD` of at least 24 characters. For Mailpit, use its SMTP port, `SMTP_LOCAL_TEST=true`, and omit SMTP credentials and implicit TLS. This email transport option works only in development and on the documented test hosts.

Generate the isolated realm with `node scripts/generate-keycloak-realm.mjs --midnight-fixtures` using the private local `.env` for that test checkout. Import it into a fresh Keycloak instance. The fixture mode adds the unrelated patient and Northern clinician required by the runner. It uses the existing direct-grant test client for automation. Set `OIDC_ISSUER` in the API and runner to the loopback realm URL, and configure the email worker’s read-only Keycloak client against the same realm. Run migrations on the disposable database and start the API and worker.

```sh
node --env-file=.env.midnight-test backend/apps/api/dist/main.js
node --env-file=.env.midnight-test backend/apps/worker/dist/consent-worker.js
node --env-file=.env.midnight-test scripts/qa/live-midnight-consent.mjs
```

Start the API and worker in separate terminals before running the last command. The runner registers fictional Arun with old NIC `902230000V` and new NIC `199022300000`, creates a Northern Hospital blood test, and exercises SMTP capture, Keycloak ownership, decision replay, Cardano Merkle preparation, real Midnight confirmation, scoped read, and revocation. Failure messages omit email tokens and record contents. It prints transaction references only after confirmation. Keep `.env.midnight-test` uncommitted.

For the browser walkthrough on the same setup, sign in as Dr. Anjali, select Venus, locate Arun by NIC, and request Northern Hospital’s Observation category. Open the captured email in a separate patient browser session. Review the named doctor, receiving and source hospitals, purpose, categories, access duration and expiry. Click **Approve**, wait for **Midnight confirmed** in the doctor’s request history, and open the records. Revoke from the patient dashboard and refresh the doctor’s access.

## Operational boundaries

- The patient browser creates a non-exportable Ed25519 key and stores it in IndexedDB. The fee-paying worker receives a signature over the action, contract, opaque request, scope commitment and expiry. Those bytes only authorize that decision. Midnight verifies the signature inside Compact. The browser application, Keycloak enrollment, and integrity of the registry remain trusted. A compromised frontend can ask the browser to sign a different action.
- Consent uses the enrolled browser profile. Clearing browser data or losing the device removes access to its signing key. Existing authorization still expires on chain and the API denies reads at expiry. A recovery and cross-device enrollment workflow is required for routine clinical use.
- A request begins in PostgreSQL and can be rejected without a ledger operation. The relayer records the opaque request on Midnight after an authenticated, signed approval, then submits the grant. The patient’s window starts when they sign, so proving and confirmation consume part of that window. Midnight requests allow 10 to 1,440 minutes.
- The approval link expires after at most 20 minutes. The same outbox delivery derives the same link on retry, and a resend invalidates the preceding capability. SMTP acceptance can be ambiguous around a worker crash, so a retry can deliver a duplicate email with the same one-time link. Each successful decision consumes the capability atomically.
- Check hospital consent activity, `OutboxEvent.lastErrorCode`, and the configured provider’s logs when delivery or confirmation fails. A revocation blocks API access immediately. If the ledger revocation cannot be confirmed within the worker’s retry budget, the API records `REVOKE_FAILED` and continues to deny access. Reconcile it after restoring the underlying network or prover.
