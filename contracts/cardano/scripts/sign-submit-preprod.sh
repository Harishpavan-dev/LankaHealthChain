#!/usr/bin/env bash
# Operator-only, NEVER run with real medical data or a production wallet.
# Read official cardano-cli help for your pinned node version before proceeding.
set -euo pipefail
umask 077
: "${CARDANO_PREPROD_ADDRESS:?Provide funded Preprod address}"
: "${CARDANO_PREPROD_UTXO:?Provide txHash#utxoIndex from the authorized wallet}"
: "${CARDANO_PREPROD_SIGNING_KEY_FILE:?Provide path to locally protected signing key}"
: "${CARDANO_METADATA_FILE:?Path to cardano-metadata.json created by prepare-batch.mjs}"
: "${CARDANO_NODE_SOCKET_PATH:?Requires a synchronized Preprod cardano-node socket}"
if [[ ! -f "$CARDANO_PREPROD_SIGNING_KEY_FILE" || ! -f "$CARDANO_METADATA_FILE" ]]; then
  echo 'Missing signing key or public metadata file' >&2; exit 2
fi
VALIDATED_METADATA="$(node - "$CARDANO_METADATA_FILE" <<'NODE'
const fs=require('fs'); const file=process.argv[2];
const m=JSON.parse(fs.readFileSync(file));
const e=m && typeof m==='object' && !Array.isArray(m) ? m['1900'] : null;
if (Object.keys(m).length!==1 || !e || typeof e!=='object' || Array.isArray(e) ||
    Object.keys(e).length!==4 || !['v','alg','root','count'].every(k=>Object.hasOwn(e,k)) ||
    e.v!==1 || e.alg!=='LHC_SHA256_MERKLE_V1' ||
    typeof e.root!=='string' || !/^[a-f0-9]{64}$/.test(e.root) ||
    !Number.isSafeInteger(e.count) || e.count<1 || e.count>10000)
 throw new Error('Refusing unexpected metadata (possible PHI leakage)');
console.log(JSON.stringify({'1900':{v:e.v,alg:e.alg,root:e.root,count:e.count}}));
NODE
)"
BATCH_ROOT="$(node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8"))["1900"].root' <<< "$VALIDATED_METADATA")"
OUT_DIR="${CARDANO_ARTIFACT_DIR:-./cardano-out/$BATCH_ROOT}"
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
if ! mkdir "$OUT_DIR/.operator-lock" 2>/dev/null; then
  echo 'Another operator session holds the batch lock' >&2; exit 2
fi
trap 'rmdir "$OUT_DIR/.operator-lock"' EXIT

# A 2 ADA payment to self ensures the transaction has a normal output;
# the rest returns to the change address.
if [[ -f "$OUT_DIR/anchor.signed" ]]; then
  if [[ ! -f "$OUT_DIR/metadata.validated.json" || "$(<"$OUT_DIR/metadata.validated.json")" != "$VALIDATED_METADATA" ]]; then
    echo 'The signed transaction belongs to a different or unknown batch. Use a separate artifact directory.' >&2; exit 2
  fi
else
  printf '%s\n' "$VALIDATED_METADATA" > "$OUT_DIR/metadata.validated.json"
  cardano-cli latest transaction build \
    --testnet-magic 1 \
    --tx-in "$CARDANO_PREPROD_UTXO" \
    --tx-out "${CARDANO_PREPROD_ADDRESS}+2000000" \
    --change-address "$CARDANO_PREPROD_ADDRESS" \
    --metadata-json-file "$OUT_DIR/metadata.validated.json" \
    --out-file "$OUT_DIR/anchor.txbody"
  cardano-cli latest transaction sign \
    --testnet-magic 1 \
    --tx-body-file "$OUT_DIR/anchor.txbody" \
    --signing-key-file "$CARDANO_PREPROD_SIGNING_KEY_FILE" \
    --out-file "$OUT_DIR/anchor.signed.part"
  mv "$OUT_DIR/anchor.signed.part" "$OUT_DIR/anchor.signed"
fi
TX_HASH="$(cardano-cli latest transaction txid --tx-file "$OUT_DIR/anchor.signed")"
if [[ ! "$TX_HASH" =~ ^[a-f0-9]{64}$ ]]; then
  echo 'Cardano CLI returned an invalid transaction identifier' >&2; exit 2
fi
if [[ -f "$OUT_DIR/tx-hash.txt" && "$(<"$OUT_DIR/tx-hash.txt")" != "$TX_HASH" ]]; then
  echo 'The signed transaction identifier changed. Review the batch artifacts.' >&2; exit 2
fi
printf '%s\n' "$TX_HASH" > "$OUT_DIR/tx-hash.txt"
echo "Signed Preprod transaction: $TX_HASH"
if [[ "${LHC_SUBMIT_PREPROD:-no}" != 'YES_I_APPROVE_TESTNET' ]]; then
  echo "NOT submitted. Set LHC_SUBMIT_PREPROD=YES_I_APPROVE_TESTNET to submit."
  exit 0
fi
if [[ -f "$OUT_DIR/submitted.txt" && "$(<"$OUT_DIR/submitted.txt")" == "$TX_HASH" ]]; then
  echo "Already submitted: $TX_HASH. Verify confirmation through the configured provider."
  exit 0
fi
case "${LHC_CARDANO_SUBMISSION_PROVIDER:-cli}" in
  mesh|koios)
    REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
    SIGNED="$(cd "$OUT_DIR" && pwd)/anchor.signed"
    pnpm --dir "$REPO" --filter @lhc/worker exec node dist/submit-preprod.js "$SIGNED" "$TX_HASH"
    ;;
  cli)
    cardano-cli latest transaction submit --testnet-magic 1 --tx-file "$OUT_DIR/anchor.signed"
    ;;
  *)
    echo 'Unsupported Cardano submission provider' >&2; exit 2
    ;;
esac
printf '%s\n' "$TX_HASH" > "$OUT_DIR/submitted.txt"
echo "Submitted transaction. Wait for confirmation, then run register-confirmed-anchor.ts."
