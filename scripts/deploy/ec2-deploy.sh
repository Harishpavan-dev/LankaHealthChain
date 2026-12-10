#!/usr/bin/env bash
# Zero-data-loss EC2 deployment script invoked on every git push (or manually).
# Preserves PostgreSQL, Keycloak, Cardano batches, and Caddy TLS named volumes.
set -euo pipefail

APP_DIR="${EC2_APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
BRANCH="${DEPLOY_BRANCH:-main}"
ENV_FILE="${ENV_FILE:-.env.ec2}"
COMPOSE_FILE="${COMPOSE_FILE:-infrastructure/docker/compose.ec2.yml}"
SEED_DEMO="${SEED_DEMO:-false}"

for arg in "$@"; do
  case "$arg" in
    --seed-demo) SEED_DEMO="true" ;;
    --skip-git) SKIP_GIT="true" ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

cd "$APP_DIR"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $APP_DIR/$ENV_FILE not found. Run scripts/deploy/setup-ec2-ubuntu.sh first." >&2
  exit 1
fi

if grep -Eq '^CONSENT_MODE=midnight[[:space:]]*$' "$ENV_FILE"; then
  export COMPOSE_PROFILES="${COMPOSE_PROFILES:+$COMPOSE_PROFILES,}midnight"
  if [ ! -s backend/apps/worker/managed/medical-consent/compiler/contract-manifest.json ]; then
    echo "ERROR: Compile the Midnight contract on EC2 before enabling midnight consent." >&2
    exit 1
  fi
  for required_var in \
    NIC_LOOKUP_KEY NIC_ENCRYPTION_KEY \
    MIDNIGHT_CONTRACT_ADDRESS MIDNIGHT_VERIFIER_TOKEN MIDNIGHT_WALLET_SEED MIDNIGHT_ISSUER_SECRET \
    MIDNIGHT_RPC_HTTP MIDNIGHT_RPC_WS MIDNIGHT_INDEXER_HTTP MIDNIGHT_INDEXER_WS \
    CONSENT_EMAIL_TOKEN_KEY CONSENT_APPROVAL_ORIGIN CONSENT_KEYCLOAK_CLIENT_SECRET \
    SMTP_USERNAME SMTP_PASSWORD SMTP_FROM; do
    if ! grep -Eq "^${required_var}=.+" "$ENV_FILE"; then
      echo "ERROR: $required_var must be set in $ENV_FILE when CONSENT_MODE=midnight." >&2
      exit 1
    fi
  done
fi

if [ "${SKIP_GIT:-false}" != "true" ]; then
  echo "==> Pulling latest code from origin/$BRANCH..."
  git fetch origin "$BRANCH"
  git reset --hard "origin/$BRANCH"
fi

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

echo "==> Checking Keycloak and public demo configuration..."
compose run --rm --no-deps -T --entrypoint bash keycloak -s -- --check-config \
  < scripts/deploy/reconcile-keycloak-theme.sh

echo "==> Ensuring PostgreSQL container is running and healthy..."
compose up -d postgres

for attempt in $(seq 1 30); do
  if compose exec -T postgres pg_isready -h 127.0.0.1 -U bootstrap_admin -d postgres >/dev/null 2>&1; then
    break
  fi
  if [ "$attempt" -eq 30 ]; then
    echo "ERROR: PostgreSQL did not become healthy in time." >&2
    exit 1
  fi
  sleep 2
done

# Back up existing databases BEFORE applying migrations or replacing app containers.
if compose exec -T postgres psql -U bootstrap_admin -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname='lankahealthchain_core'" | grep -q 1; then
  mkdir -p "$APP_DIR/backups"
  BACKUP_FILE="$APP_DIR/backups/pg-backup-$(date -u +%Y%m%d-%H%M%S).sql.gz"
  echo "==> Backing up existing PostgreSQL databases to $BACKUP_FILE..."
  compose exec -T postgres pg_dumpall -U bootstrap_admin | gzip -c > "$BACKUP_FILE"
  chmod 600 "$BACKUP_FILE"
  # Retain the 7 most recent backups to protect EC2 disk space.
  ls -1t "$APP_DIR/backups"/pg-backup-*.sql.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
fi

echo "==> Building updated Docker images (sequentially to conserve EC2 disk & RAM)..."
compose build api
compose build frontend

echo "==> Applying non-destructive Prisma migrations (preserving existing data)..."
compose run --rm migrate

if [ "$SEED_DEMO" = "true" ]; then
  echo "==> Seeding initial synthetic demo data (idempotent upsert)..."
  set -a
  # shellcheck disable=SC1090
  . "./$ENV_FILE"
  set +a
  compose run --rm \
    -e HOSPITAL_NORTHERN_URL="http://hospital-northern:${HOSPITAL_NORTHERN_PORT:-4101}" \
    -e HOSPITAL_JAFFNA_URL="http://hospital-jaffna:${HOSPITAL_JAFFNA_PORT:-4102}" \
    -e HOSPITAL_VENUS_URL="http://hospital-venus:${HOSPITAL_VENUS_PORT:-4103}" \
    migrate sh -ec 'pnpm db:seed'
fi

echo "==> Starting updated application services..."
compose up -d --remove-orphans

echo "==> Verifying service health..."
for attempt in $(seq 1 30); do
  if compose exec -T api node -e \
    "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    break
  fi
  if [ "$attempt" -eq 30 ]; then
    echo "ERROR: Core API failed health check." >&2
    compose ps
    compose logs --tail=80 api
    exit 1
  fi
  sleep 2
done

for attempt in $(seq 1 20); do
  if compose exec -T frontend node -e \
    "fetch('http://127.0.0.1:3001/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    break
  fi
  if [ "$attempt" -eq 20 ]; then
    echo "ERROR: Frontend failed health check." >&2
    compose ps
    compose logs --tail=80 frontend
    exit 1
  fi
  sleep 2
done

if grep -Eq '^CONSENT_MODE=midnight[[:space:]]*$' "$ENV_FILE"; then
  echo "==> Verifying Midnight consent worker..."
  for attempt in $(seq 1 20); do
    if compose exec -T consent-worker node -e \
      "fetch('http://127.0.0.1:4300/verify-consent', { method: 'POST', signal: AbortSignal.timeout(3000) }).then(r => process.exit(r.status === 401 ? 0 : 1)).catch(() => process.exit(1))"; then
      break
    fi
    if [ "$attempt" -eq 20 ]; then
      echo "ERROR: consent-worker failed readiness check." >&2
      compose ps
      compose logs --tail=80 consent-worker
      exit 1
    fi
    sleep 2
  done
fi

echo "==> Verifying Keycloak realm discovery..."
for attempt in $(seq 1 30); do
  if compose exec -T api node -e '
    fetch(`${process.env.KEYCLOAK_INTERNAL_ISSUER}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(3000),
    }).then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1));
  '; then
    break
  fi
  if [ "$attempt" -eq 30 ]; then
    echo "ERROR: Keycloak realm discovery failed. Check the keycloak container logs." >&2
    exit 1
  fi
  sleep 2
done

echo "==> Applying login theme to the existing Keycloak realm..."
compose exec -T keycloak bash -s < scripts/deploy/reconcile-keycloak-theme.sh

echo "==> Verifying the themed Keycloak sign-in form..."
if ! compose exec -T api node --input-type=module -e '
  import { createHash, randomBytes } from "node:crypto";

  const url = new URL(`${process.env.KEYCLOAK_INTERNAL_ISSUER}/protocol/openid-connect/auth`);
  const challenge = createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url");
  url.search = new URLSearchParams({
    client_id: process.env.LHC_BROWSER_OIDC_CLIENT_ID,
    redirect_uri: new URL("/admin", process.env.WEB_BASE_URL).href,
    response_type: "code",
    scope: "openid",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  const page = await response.text();
  process.exitCode = response.ok && page.includes("/login/lankahealthchain/css/lankahealthchain.css")
    && page.includes("/login-actions/authenticate") ? 0 : 1;
'; then
  echo "ERROR: Keycloak did not render the branded browser sign-in form. Check the theme and browser client redirect URI settings." >&2
  exit 1
fi

echo "==> Pruning unused Docker images and old build cache..."
docker image prune -f
docker builder prune -f --filter "until=24h" >/dev/null 2>&1 || true

echo "==> Deployment complete. Current container status:"
compose ps
