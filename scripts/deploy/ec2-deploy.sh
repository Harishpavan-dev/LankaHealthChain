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

if [ "${SKIP_GIT:-false}" != "true" ]; then
  echo "==> Pulling latest code from origin/$BRANCH..."
  git fetch origin "$BRANCH"
  git reset --hard "origin/$BRANCH"
fi

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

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

echo "==> Pruning unused Docker images and old build cache..."
docker image prune -f
docker builder prune -f --filter "until=24h" >/dev/null 2>&1 || true

echo "==> Deployment complete. Current container status:"
compose ps
