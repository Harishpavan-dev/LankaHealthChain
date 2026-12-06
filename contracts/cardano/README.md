# Cardano Preprod record integrity

The Doctor portal saves each synthetic FHIR revision with a SHA-256 commitment derived from the resource and a private random nonce. The outbox worker groups commitments into a Merkle tree and stores a proof for each revision. The root identifies the batch. For example, correcting a synthetic lab result from `120` to `125` creates a separate revision and commitment. Each revision can be verified against the batch that contains it.

The Network Admin portal prepares a transaction with Mesh. Lace signs it, and the API submits the signed bytes through Koios Preprod. The transaction returns the funding output to the same address after deducting the test ADA fee. Metadata label `1900` contains the protocol version, algorithm, Merkle root, and leaf count. Report content, patient identifiers, record IDs, nonces, individual commitments, and proofs stay off-chain. Lace keeps the private key and returns only the signature witness.

## Configure an operator

1. Apply the Core Prisma migrations, including `202612050021_cardano_preprod_batches`, before starting the updated API and worker. The Compose stack uses `migrate-and-seed`. For a native run, load the target Core `DATABASE_URL` into the shell and run `pnpm --filter @lhc/database db:migrate`. Existing prepared batches remain usable, and legacy transaction hashes are queued for reconciliation.
2. Set the variables below in the environment used by the **API**. The Koios public tier works with `KOIOS_PREPROD_API_TOKEN` unset. An optional token for higher limits belongs in the API environment. For a Blockfrost deployment, set `CARDANO_PROVIDER=blockfrost`, the Blockfrost Preprod API URL, and `BLOCKFROST_PREPROD_PROJECT_ID`.
3. In Keycloak, use a dedicated operator account with the `network_admin` realm role. Set `CARDANO_OPERATOR_SUBJECTS` to the comma-separated Keycloak user IDs (`sub` claims) of authorized operators, then restart the API with that environment. An empty allowlist gives network admins a read-only batch view.
4. Open the app on HTTPS or localhost in a browser with the Lace extension. Select **Preprod** in Lace. Fund the wallet from the official faucet and wait for a single ADA-only output worth at least 2 tADA. [Lace network settings](https://www.lace.io/faq) · [Cardano testnet faucet](https://docs.cardano.org/cardano-testnets/tools/faucet/)

```dotenv
CARDANO_NETWORK=preprod
CARDANO_PROVIDER=koios
CARDANO_METADATA_API_BASE_URL=https://preprod.koios.rest/api/v1
KOIOS_PREPROD_API_TOKEN=
CARDANO_OPERATOR_SUBJECTS=<keycloak-operator-user-id>
```

The API checks the unspent funding output and fee parameters against Koios Preprod. It verifies the Lace CIP-30 witness against the exact transaction prepared with Mesh. [CoinCeylon UniHack](https://www.coinceylon.com/unihack2026/) · [Mesh SDK](https://meshjs.dev/apis) · [CIP-30](https://cips.cardano.org/cip/CIP-0030) · [Koios API](https://koios.rest/api.html)

## Run a funded-wallet smoke test

1. As a Doctor, save a synthetic **Lab report** under **Your clinical records**. Keep track of its version.
2. After the worker prepares the batch, open **Network Admin → Cardano Preprod** and select **Refresh batches**. On the pending batch, select **Sign and submit with Lace**. Check the wallet network and approve the transaction in Lace.
3. Select **Refresh batches** until the batch shows **Confirmed**. Open **View transaction** in the batch row and compare the root and count in label `1900` with the app's batch details.
4. As the author, reopen that report and select **Verify integrity**. Check that it shows **Verified** for the saved revision. The patient owner and doctors with authorized scoped access can also verify the revision.
5. Record the transaction hash, Merkle root, record count, and result in the [deployment acceptance checklist](../../docs/testing/deployment-checklist.md) or the corresponding test record.

## Read the status and recover from a failure

| Status | What it means |
| --- | --- |
| **Pending** | The batch is ready for an authorized Lace signature. A prepared draft reserves its funding output for 600 Preprod slots. |
| **Submitted** | The API accepted the witness and saved the signed transaction for submission. **Awaiting provider acknowledgement** remains visible until Koios accepts the bytes or the transaction appears on-chain. |
| **Confirmed** | The transaction has at least three blocks of depth including its own block. Metadata label `1900` and the complete set of local proofs match. The API periodically rechecks the chain evidence. |
| **Failed** | Check the reason in the batch row. For **Transaction expired**, an authorized operator can prepare and sign a fresh transaction. Temporary provider errors are retried with the same signed bytes. |
| **Verified** | The Doctor portal checked the selected revision's stored commitment and Merkle proof against the confirmed Preprod batch. The API reports `onchainVerified: true` for that revision. |

If the batch is missing, check that the preparation worker is running. If the signing button is missing, check the user's `network_admin` role, the operator allowlist, and the API's provider settings. If Lace funding is unavailable, check that Lace is on **Preprod** and has a qualifying output. Another batch may temporarily reserve the same funding output.

## Verification coverage

Local checks exercised Mesh serialization, signature validation, PostgreSQL persistence, submission retries, confirmation depth, expiry, and record-proof verification. The 6 December 2026 funded Lace test confirmed a synthetic Encounter batch on Preprod. The authenticated Doctor verification API returned `onchainVerified: true` for its exact revision. [Live test evidence](../../docs/testing/deployment-checklist.md)

The same lifecycle can be tested offline with production Mesh serialization and disposable PostgreSQL. Build the shared package, database, API and worker TypeScript packages, then run `node --test tests/integration/cardano-lace.test.mjs` with `LHC_CARDANO_LOCAL_TESTS=YES` and `LHC_CARDANO_DB_TEST_URL` pointing to a migrated, disposable loopback database named `cardano_*`. The test simulates provider responses to cover retries, expiry and confirmation depth.

For a read-only live check after signing, load the API configuration in your terminal and set `LHC_CARDANO_LIVE_TX_HASH`, `LHC_CARDANO_LIVE_ROOT` and `LHC_CARDANO_LIVE_COUNT` from the confirmed batch. Run the same test file. Creating the transaction requires funded Lace. Checking a previously confirmed transaction needs the batch values and access to the Preprod provider.

## Automatic Preprod signing

Run the signer as a separate process. It uses a dedicated Cardano payment key and a confidential Keycloak service account to claim drafts through the existing API. It rebuilds the expected Merkle metadata transaction from the wallet's Preprod input and checks the exact CBOR, validity window, and fee ceiling before signing. The existing API submits and reconciles the signed transaction. The signer does not need a desktop browser session.

1. In Keycloak, create a confidential client with **Service accounts** enabled. Disable interactive and direct access grants. Limit the service account and client role scope to the `cardano_operator` realm role. Add the API audience to its access token and add the service account user's subject to the API's `CARDANO_OPERATOR_SUBJECTS`. Restart the API to reload the allowlist and updated code.
2. Give only the signer process access to the directory containing the private payment key and Keycloak client secret. On Unix use private files with mode `0600` and a private parent directory. On Windows restrict access with file and directory ACLs. Use a dedicated low-balance wallet and a managed key store for a production deployment.
3. Set these variables for the signer process. Load the same Preprod provider configuration used by the API.

```dotenv
CARDANO_NETWORK=preprod
CARDANO_PROVIDER=koios
OIDC_ISSUER=http://localhost:8080/realms/lankahealthchain
CARDANO_SIGNER_API_URL=http://localhost:4400/api/v1
CARDANO_SIGNER_CLIENT_ID=lhc-cardano-signer
CARDANO_SIGNER_CLIENT_SECRET_FILE=/absolute/private/path/keycloak-client.secret
CARDANO_SIGNER_KEY_FILE=/absolute/private/path/payment-key.pem
CARDANO_SIGNER_MAX_FEE_LOVELACE=300000
CARDANO_SIGNER_POLL_MS=30000
```

4. From the repository root, build the API package and initialize the signer wallet once. The command refuses to overwrite an existing key. Fund the returned Preprod address with an ADA-only output of at least 2 tADA. Then start the signer.

```bash
pnpm --filter @lhc/api build
pnpm --filter @lhc/api cardano:signer --init-wallet
pnpm --filter @lhc/api cardano:signer
```

The signer works through pending batches and retries expired transactions with fresh drafts. Database reservations prevent competing operators from reusing the same funding input. For a one-cycle check, run `pnpm --filter @lhc/api cardano:signer --once`. The existing [funded-wallet verification steps](#run-a-funded-wallet-smoke-test) describe how to confirm the resulting transaction and exact record proof in the portal.

## EC2 demo automation

The EC2 Compose file has an opt-in `cardano-signer` service that reuses the API image built by CI/CD. Keep the deployment on Cardano Preprod and use the HTTPS site origin for the signer API and Keycloak issuer.

1. Create a dedicated confidential signer client in the **EC2** Keycloak realm. Grant its service account `cardano_operator`, configure the API audience, and allowlist its own subject in the server's private `.env.ec2`.
2. Provision `payment-key.pem` and `keycloak-client.secret` in a private directory outside the repository, such as `/etc/lankahealthchain/cardano-signer`. Use the EC2 client's secret. If reusing a funded Preprod project wallet, stop the laptop signer before activating the EC2 signer. Transfer only the dedicated project payment key over a verified private channel or provision it through your secret manager. Give the signer UID `1000` read access and use owner-only file permissions.
3. Set `CARDANO_NETWORK=preprod`, `CARDANO_PROVIDER=koios`, `CARDANO_METADATA_API_BASE_URL=https://preprod.koios.rest/api/v1`, and the `CARDANO_SIGNER_*` settings in `.env.ec2`. Enable `COMPOSE_PROFILES=cardano-signer` after the private files are in place. The existing deployment workflow will then start the signer along with the API and preparation worker.
4. Check the signer service logs, save a synthetic record, and verify the batch transaction on Preprod. Use the exact record's verification endpoint to test its Merkle proof from the deployed app.

## Existing CLI workflow

Use the existing CLI to prepare and verify local artifacts when needed.

```bash
node contracts/cardano/scripts/prepare-batch.mjs commitments.json /tmp/lhc-batch
node contracts/cardano/scripts/verify-batch.mjs \
  /tmp/lhc-batch/private-inclusion-proofs.json /tmp/lhc-batch/cardano-metadata.json 0
```

Input must be randomized commitments. Keep `private-inclusion-proofs.json` access-controlled. An authorized operator with a funded Preprod wallet and a local signing-key file can use `sign-submit-preprod.sh`. It requires `LHC_SUBMIT_PREPROD=YES_I_APPROVE_TESTNET` to broadcast. Set `LHC_CARDANO_SUBMISSION_PROVIDER=koios` for the Koios transport. The existing `mesh` option uses Blockfrost. Keep the signed envelope so retries can reuse the same bytes. After confirmation, `register-confirmed-anchor.ts` checks Preprod and the full private manifest before registering the transaction against the same database batch. Use one signing workflow per batch.
