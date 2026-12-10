#!/usr/bin/env bash
# One-time Ubuntu (22.04 / 24.04) EC2 server bootstrap for LankaHealthChain.
# Installs Docker Engine + Compose v2, configures UFW & swap, initializes .env.ec2,
# generates the Keycloak realm import, and starts the stack.
#
# Usage:
#   sudo bash scripts/deploy/setup-ec2-ubuntu.sh --domain lhc.example.com --email ops@example.com
set -euo pipefail

DOMAIN=""
ACME_EMAIL=""
ENABLE_DEMO="true"
SEED_DEMO="false"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --email) ACME_EMAIL="$2"; shift 2 ;;
    --no-demo-users) ENABLE_DEMO="false"; shift ;;
    --seed-demo) SEED_DEMO="true"; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$APP_DIR"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root or with sudo: sudo bash scripts/deploy/setup-ec2-ubuntu.sh ..." >&2
  exit 1
fi

echo "==> Installing base Ubuntu packages..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git jq ufw openssl gzip

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine & Docker Compose plugin..."
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi

if [ -n "${SUDO_USER:-}" ] && id "$SUDO_USER" >/dev/null 2>&1; then
  usermod -aG docker "$SUDO_USER"
  echo "==> Added $SUDO_USER to docker group."
fi

# Add 4 GB swap if RAM < 7.5 GiB and no swap is currently enabled.
TOTAL_MEM_KB="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
if [ "$TOTAL_MEM_KB" -lt 7800000 ] && [ "$(swapon --show | wc -l)" -eq 0 ]; then
  echo "==> Configuring 4 GB swap file for Next.js / TypeScript / Midnight proof workloads..."
  fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

echo "==> Configuring UFW firewall (SSH 22, HTTP 80, HTTPS 443)..."
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# Detect EC2 public IP via IMDSv2 if no domain was provided.
CADDY_FILE_VALUE="./Caddyfile.ec2"
if [ -z "$DOMAIN" ]; then
  TOKEN="$(curl -fsS -m 2 -X PUT 'http://169.254.169.254/latest/api/token' \
    -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' 2>/dev/null || true)"
  PUBLIC_IP=""
  if [ -n "$TOKEN" ]; then
    PUBLIC_IP="$(curl -fsS -m 2 -H "X-aws-ec2-metadata-token: $TOKEN" \
      'http://169.254.169.254/latest/meta-data/public-ipv4' 2>/dev/null || true)"
  fi
  if [ -z "$PUBLIC_IP" ]; then
    PUBLIC_IP="$(curl -fsS -m 3 https://checkip.amazonaws.com 2>/dev/null || true)"
  fi
  if [ -z "$PUBLIC_IP" ]; then
    echo "ERROR: Could not detect EC2 public IP. Re-run with --domain <your-domain>." >&2
    exit 1
  fi
  DOMAIN="${PUBLIC_IP}"
  CADDY_FILE_VALUE="./Caddyfile.ec2.ip"
  echo "==> No --domain supplied; configuring direct Public IP HTTPS: https://${DOMAIN}"
fi

if [ -z "$ACME_EMAIL" ]; then
  if [ "$CADDY_FILE_VALUE" = "./Caddyfile.ec2.ip" ]; then
    ACME_EMAIL="admin@localhost"
  else
    ACME_EMAIL="admin@${DOMAIN}"
  fi
fi

ENV_FILE="$APP_DIR/.env.ec2"
if [ ! -f "$ENV_FILE" ]; then
  echo "==> Creating $ENV_FILE with randomized production-strength secrets..."
  cp "$APP_DIR/.env.ec2.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  rand_hex() { openssl rand -hex "$1"; }

  sed -i "s|CHANGE_EC2_DOMAIN|${DOMAIN}|g" "$ENV_FILE"
  sed -i "s|admin@CHANGE_EC2_DOMAIN|${ACME_EMAIL}|g" "$ENV_FILE"
  sed -i "s|ACME_EMAIL=.*|ACME_EMAIL=${ACME_EMAIL}|" "$ENV_FILE"
  sed -i "s|CADDY_FILE=.*|CADDY_FILE=${CADDY_FILE_VALUE}|" "$ENV_FILE"
  sed -i "s|EC2_ENABLE_DEMO_USERS=.*|EC2_ENABLE_DEMO_USERS=${ENABLE_DEMO}|" "$ENV_FILE"

  sed -i "s|CHANGE_KEYCLOAK_ADMIN_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_PROVISIONER_CLIENT_SECRET|$(rand_hex 32)|g" "$ENV_FILE"
  sed -i "s|CHANGE_BOOTSTRAP_DB_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_CORE_DB_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_NORTHERN_DB_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_JAFFNA_DB_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_VENUS_DB_PASSWORD|$(rand_hex 24)|g" "$ENV_FILE"
  sed -i "s|CHANGE_NORTHERN_SERVICE_SECRET_WITH_64_RANDOM_CHARACTERS|$(rand_hex 32)|g" "$ENV_FILE"
  sed -i "s|CHANGE_JAFFNA_SERVICE_SECRET_WITH_64_RANDOM_CHARACTERS|$(rand_hex 32)|g" "$ENV_FILE"
  sed -i "s|CHANGE_VENUS_SERVICE_SECRET_WITH_64_RANDOM_CHARACTERS|$(rand_hex 32)|g" "$ENV_FILE"
  sed -i "s|^NIC_LOOKUP_KEY=.*|NIC_LOOKUP_KEY=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^NIC_ENCRYPTION_KEY=.*|NIC_ENCRYPTION_KEY=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^MIDNIGHT_VERIFIER_TOKEN=.*|MIDNIGHT_VERIFIER_TOKEN=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^MIDNIGHT_ISSUER_SECRET=.*|MIDNIGHT_ISSUER_SECRET=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^CONSENT_EMAIL_TOKEN_KEY=.*|CONSENT_EMAIL_TOKEN_KEY=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^CONSENT_KEYCLOAK_CLIENT_SECRET=.*|CONSENT_KEYCLOAK_CLIENT_SECRET=$(rand_hex 32)|" "$ENV_FILE"
  sed -i "s|^CONSENT_APPROVAL_ORIGIN=.*|CONSENT_APPROVAL_ORIGIN=https://${DOMAIN}|" "$ENV_FILE"
  sed -i "s|^CONSENT_KEYCLOAK_ISSUER=.*|CONSENT_KEYCLOAK_ISSUER=http://keycloak:8080/auth/realms/lankahealthchain|" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_PATIENT_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_DOCTOR_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_ADMIN_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_HOSPITAL_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_AUDITOR_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
  sed -i "s|CHANGE_DEMO_RESEARCHER_PASSWORD|$(rand_hex 20)|g" "$ENV_FILE"
else
  echo "==> Reusing existing $ENV_FILE (preserving existing DB credentials)."
fi

echo "==> Generating private Keycloak realm import..."
if command -v node >/dev/null 2>&1; then
  node scripts/deploy/generate-ec2-realm.mjs .env.ec2
else
  docker run --rm -v "$APP_DIR:/workspace" -w /workspace node:22.22.3-bookworm-slim \
    node scripts/deploy/generate-ec2-realm.mjs .env.ec2
fi

if [ -n "${SUDO_USER:-}" ] && id "$SUDO_USER" >/dev/null 2>&1; then
  chown -R "$SUDO_USER:$SUDO_USER" "$APP_DIR/private" "$ENV_FILE"
fi

echo "==> Deploying Docker stack on EC2..."
DEPLOY_ARGS=(--skip-git)
if [ "$SEED_DEMO" = "true" ]; then
  DEPLOY_ARGS+=(--seed-demo)
fi
bash scripts/deploy/ec2-deploy.sh "${DEPLOY_ARGS[@]}"

if [ -n "${SUDO_USER:-}" ] && id "$SUDO_USER" >/dev/null 2>&1; then
  mkdir -p "$APP_DIR/backups"
  chown -R "$SUDO_USER:$SUDO_USER" "$APP_DIR/backups" "$APP_DIR/private" "$ENV_FILE"
fi

echo ""
echo "Setup complete! Site URL: https://${DOMAIN}"
echo "Keycloak Admin URL: https://${DOMAIN}/auth"
echo "API Health URL: https://${DOMAIN}/api/v1/health"
