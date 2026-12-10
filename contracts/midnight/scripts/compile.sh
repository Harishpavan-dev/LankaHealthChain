#!/usr/bin/env bash
set -euo pipefail
# Compiles Ledger 9 proof circuits. Never publish patient witness secrets or keys.
cd "$(dirname "$0")/../../.."
if ! command -v compact >/dev/null 2>&1; then
  echo 'Compact CLI missing: follow https://docs.midnight.network/getting-started/installation' >&2
  exit 2
fi
VER="$(compact compile --version)"
if [[ "$VER" != 0.37.0* ]]; then
  echo "Expected Ledger 9 Compact toolchain 0.37.0, found: $VER" >&2
  echo 'Run: compact update 0.37.0' >&2
  exit 2
fi
directory="${MIDNIGHT_ARTIFACT_DIR:-backend/apps/worker/managed/medical-consent}"
mkdir -p "$directory"
compact compile contracts/midnight/compact/medical-consent.compact "$directory"
printf 'Contract generated locally. NO testnet transaction/deployment has occurred.\n'
