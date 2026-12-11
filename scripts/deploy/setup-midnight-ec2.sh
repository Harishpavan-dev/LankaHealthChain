#!/usr/bin/env bash
# Interactive EC2 configurator for Midnight Preview/Preprod consent + Gmail SMTP.
# Updates .env.ec2 in place, deploys the Midnight contract if needed, and rolls out the stack.
set -euo pipefail

APP_DIR="${EC2_APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ENV_FILE="${ENV_FILE:-.env.ec2}"
COMPOSE_FILE="${COMPOSE_FILE:-infrastructure/docker/compose.ec2.yml}"

cd "$APP_DIR"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $APP_DIR/$ENV_FILE not found. Run scripts/deploy/setup-ec2-ubuntu.sh first." >&2
  exit 1
fi

get_env() {
  local key="$1"
  KEY="$key" awk -F= '$1 == ENVIRON["KEY"] { sub(/^[^=]*=/, ""); print; exit }' "$ENV_FILE"
}

set_env() {
  local key="$1"
  local val="$2"
  local tmp
  tmp="$(mktemp)"
  chmod 600 "$tmp"
  KEY="$key" VAL="$val" awk '
    BEGIN { found = 0 }
    $0 ~ ("^" ENVIRON["KEY"] "=") {
      print ENVIRON["KEY"] "=" ENVIRON["VAL"]
      found = 1
      next
    }
    { print }
    END {
      if (!found) print ENVIRON["KEY"] "=" ENVIRON["VAL"]
    }
  ' "$ENV_FILE" > "$tmp"
  mv "$tmp" "$ENV_FILE"
}

ensure_hex_secret() {
  local key="$1"
  local current
  current="$(get_env "$key")"
  if [[ ! "$current" =~ ^[0-9a-fA-F]{64}$ ]]; then
    set_env "$key" "$(openssl rand -hex 32)"
    echo "Generated 32-byte hex secret for $key."
  fi
}

prompt_if_empty() {
  local key="$1"
  local label="$2"
  local secret="${3:-false}"
  local current
  current="$(get_env "$key")"
  if [ -n "$current" ] && [[ "$current" != CHANGE_* ]]; then
    return 0
  fi
  if [ ! -t 0 ]; then
    echo "ERROR: $key is missing in $ENV_FILE (non-interactive shell)." >&2
    exit 1
  fi
  local value=""
  while [ -z "$value" ]; do
    if [ "$secret" = "true" ]; then
      read -rsp "Enter $label ($key): " value
      echo ""
    else
      read -rp "Enter $label ($key): " value
    fi
  done
  set_env "$key" "$value"
}

echo "==> Step 1: Generating random 32-byte hex keys where missing..."
ensure_hex_secret "NIC_LOOKUP_KEY"
ensure_hex_secret "NIC_ENCRYPTION_KEY"
ensure_hex_secret "MIDNIGHT_VERIFIER_TOKEN"
ensure_hex_secret "MIDNIGHT_ISSUER_SECRET"
ensure_hex_secret "CONSENT_EMAIL_TOKEN_KEY"
ensure_hex_secret "CONSENT_KEYCLOAK_CLIENT_SECRET"
ensure_hex_secret "MIDNIGHT_WALLET_SEED"

WEB_URL="$(get_env "WEB_BASE_URL")"
if [ -z "$WEB_URL" ] || [[ "$WEB_URL" == *CHANGE_EC2_DOMAIN* ]]; then
  echo "ERROR: WEB_BASE_URL is not configured in $ENV_FILE." >&2
  exit 1
fi

NETWORK="$(get_env "MIDNIGHT_NETWORK")"
if [ -t 0 ]; then
  read -rp "Midnight network [preview/preprod] (preview): " NETWORK_CHOICE
  NETWORK="${NETWORK_CHOICE:-preview}"
elif [ -z "$NETWORK" ] || [[ "$NETWORK" == CHANGE_* ]]; then
  NETWORK="preview"
fi
if [[ "$NETWORK" != "preview" && "$NETWORK" != "preprod" ]]; then
  echo "ERROR: MIDNIGHT_NETWORK must be preview or preprod." >&2
  exit 1
fi
set_env "MIDNIGHT_NETWORK" "$NETWORK"
set_env "MIDNIGHT_PROOF_URL" "http://midnight-proof-server:6300"
set_env "CONSENT_APPROVAL_ORIGIN" "$WEB_URL"
set_env "CONSENT_KEYCLOAK_ISSUER" "http://keycloak:8080/auth/realms/lankahealthchain"
set_env "CONSENT_KEYCLOAK_CLIENT_ID" "lhc-consent-email"
set_env "EC2_PUBLIC_DEMO_PASSWORD" ""

# Gmail SMTP defaults
if [ -z "$(get_env "SMTP_HOST")" ]; then set_env "SMTP_HOST" "smtp.gmail.com"; fi
if [ -z "$(get_env "SMTP_PORT")" ]; then set_env "SMTP_PORT" "465"; fi
set_env "SMTP_IMPLICIT_TLS" "true"
set_env "SMTP_LOCAL_TEST" "false"

if [ "$NETWORK" = "preview" ]; then
  echo "==> Configuring public Midnight Preview endpoints (no Blockfrost token required)..."
  set_env "MIDNIGHT_RPC_HTTP" "https://rpc.preview.midnight.network"
  set_env "MIDNIGHT_RPC_WS" "wss://rpc.preview.midnight.network"
  set_env "MIDNIGHT_INDEXER_HTTP" "https://indexer.preview.midnight.network/api/v4/graphql"
  set_env "MIDNIGHT_INDEXER_WS" "wss://indexer.preview.midnight.network/api/v4/graphql/ws"
else
  echo "==> Checking Midnight Preprod & Gmail credentials in $ENV_FILE..."
  prompt_if_empty "MIDNIGHT_RPC_HTTP" "Midnight Preprod RPC HTTPS URL (with provider token)"
  prompt_if_empty "MIDNIGHT_RPC_WS" "Midnight Preprod RPC WSS URL (with provider token)"
  prompt_if_empty "MIDNIGHT_INDEXER_HTTP" "Midnight Preprod Indexer HTTPS URL (with provider token)"
  prompt_if_empty "MIDNIGHT_INDEXER_WS" "Midnight Preprod Indexer WSS URL (with provider token)"
fi
prompt_if_empty "SMTP_USERNAME" "Gmail address"
prompt_if_empty "SMTP_PASSWORD" "Gmail App Password (16 chars)" "true"
if [ -z "$(get_env "SMTP_FROM")" ]; then
  set_env "SMTP_FROM" "$(get_env "SMTP_USERNAME")"
fi

echo "==> Step 3: Checking compiled Midnight Compact artifacts..."
MANIFEST="backend/apps/worker/managed/medical-consent/compiler/contract-manifest.json"
if [ ! -s "$MANIFEST" ]; then
  if command -v compact >/dev/null 2>&1; then
    echo "Compiling Midnight Compact contract locally on EC2..."
    pnpm contracts:midnight:compile
  else
    echo "ERROR: Missing $MANIFEST and Compact CLI is not installed." >&2
    echo "Install Compact 0.37.0 (https://docs.midnight.network/getting-started/installation) and run: pnpm contracts:midnight:compile" >&2
    echo "Or copy backend/apps/worker/managed/medical-consent from your build machine to EC2." >&2
    exit 1
  fi
fi

compose_midnight() {
  docker compose --env-file "$ENV_FILE" --profile midnight -f "$COMPOSE_FILE" "$@"
}

if [ -z "$(get_env "MIDNIGHT_CONTRACT_ADDRESS")" ]; then
  echo "==> Step 4: Building backend image & starting midnight-proof-server for contract deployment..."
  compose_midnight build api
  compose_midnight up -d midnight-proof-server

  echo "==> Dedicated EC2 relayer address on Midnight $NETWORK:"
  RELAYER_ADDRESS="$(compose_midnight run --rm --no-deps consent-worker \
    node backend/apps/worker/dist/deploy-midnight.js address | tr -d '\r')"
  echo "$RELAYER_ADDRESS"

  if [ -t 0 ]; then
    echo "Fund this exact address with test tNIGHT using the $NETWORK faucet or your Lace $NETWORK wallet."
    echo "The Lace wallet's existing DUST belongs to that wallet; the EC2 relayer will register its own tNIGHT for DUST."
    read -rp "After tNIGHT reaches this address, press Enter to register DUST and deploy..." _
  fi

  echo "==> Registering DUST (if needed)..."
  compose_midnight run --rm --no-deps consent-worker \
    node backend/apps/worker/dist/deploy-midnight.js register-dust || true

  echo "==> Deploying Midnight consent contract (may take ~1-2 minutes for ZK proof)..."
  DEPLOY_JSON="$(compose_midnight run --rm --no-deps consent-worker \
    node backend/apps/worker/dist/deploy-midnight.js deploy | tr -d '\r')"
  echo "$DEPLOY_JSON"

  CONTRACT_ADDR="$(printf '%s\n' "$DEPLOY_JSON" | grep -oE '"address"[[:space:]]*:[[:space:]]*"[0-9a-fA-F]{64}"' | head -n1 | sed -E 's/.*"([0-9a-fA-F]{64})"/\1/' || true)"
  TX_ID="$(printf '%s\n' "$DEPLOY_JSON" | grep -oE '"txId"[[:space:]]*:[[:space:]]*"[0-9a-fA-F]+"' | head -n1 | sed -E 's/.*"([0-9a-fA-F]+)"/\1/' || true)"

  if [ -z "$CONTRACT_ADDR" ]; then
    echo "ERROR: Could not parse address from deploy output." >&2
    exit 1
  fi

  if [ -n "$TX_ID" ]; then
    echo "==> Confirming deployment transaction $TX_ID..."
    for attempt in $(seq 1 30); do
      if compose_midnight run --rm --no-deps consent-worker \
        node backend/apps/worker/dist/deploy-midnight.js confirm "$TX_ID" | grep -q '"ok":true'; then
        break
      fi
      if [ "$attempt" -eq 30 ]; then
        echo "ERROR: Deployment confirmation timed out for $TX_ID." >&2
        exit 1
      fi
      sleep 5
    done
  fi

  set_env "MIDNIGHT_CONTRACT_ADDRESS" "$CONTRACT_ADDR"
  echo "Saved MIDNIGHT_CONTRACT_ADDRESS=$CONTRACT_ADDR to $ENV_FILE."
fi

echo "==> Step 5: Enabling CONSENT_MODE=midnight and deploying EC2 stack..."
set_env "CONSENT_MODE" "midnight"
bash scripts/deploy/ec2-deploy.sh --skip-git
