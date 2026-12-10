# EC2 Ubuntu Server Hosting & CI/CD Guide

This guide sets up LankaHealthChain on an AWS EC2 Ubuntu Server (`22.04` or `24.04` LTS) using Docker Compose, Caddy HTTPS reverse proxy, persistent database volumes, and automatic GitHub Actions redeployment on every `git push` to `main`.

## 1. EC2 Instance & AWS Security Group

- **Recommended instance**: `t3.medium` (2 vCPU, 4 GB RAM) or `t3.large` (2 vCPU, 8 GB RAM), with at least **30 GB gp3 EBS** storage.
  - The setup script automatically adds a 4 GB swap file if system RAM is under 7.5 GB so Next.js and TypeScript Docker builds do not run out of memory.
- **OS**: Ubuntu Server 22.04 LTS or 24.04 LTS (`x86_64` or `arm64`).
- **AWS Security Group inbound rules**:
  - `22` (TCP): SSH (restrict to your IP and/or GitHub Actions if desired)
  - `80` (TCP): HTTP (`0.0.0.0/0`) — required for Caddy ACME TLS certificate challenge and HTTP-to-HTTPS redirect
  - `443` (TCP): HTTPS (`0.0.0.0/0`) — public web, API (`/api/*`), and Keycloak (`/auth/*`) traffic

> PostgreSQL (`5432`), Core API (`3000`), and Next.js (`3001`) bind only to `127.0.0.1` or internal Docker networks, never directly to the public Internet.

## 2. One-Time Ubuntu Server Setup

SSH into your EC2 Ubuntu instance, clone the repository into `/opt/lankahealthchain`, and run the setup script:

```bash
sudo mkdir -p /opt/lankahealthchain
sudo chown "$USER:$USER" /opt/lankahealthchain
git clone https://github.com/Harishpavan-dev/LankaHealthChain.git /opt/lankahealthchain
cd /opt/lankahealthchain

# Option A: Using your own domain pointed to the EC2 Public IP (A record, Let's Encrypt HTTPS)
sudo bash scripts/deploy/setup-ec2-ubuntu.sh --domain app.yourdomain.com --email you@yourdomain.com --seed-demo

# Option B: No domain yet? Omit --domain to open directly via your EC2 Public IP (https://<EC2_PUBLIC_IP>)
sudo bash scripts/deploy/setup-ec2-ubuntu.sh --seed-demo
```

> **Note for Public IP mode (Option B):** Typing `<EC2_PUBLIC_IP>` or `http://<EC2_PUBLIC_IP>` redirects to `https://<EC2_PUBLIC_IP>` using Caddy's `tls internal` certificate (since Let's Encrypt requires a domain name and the browser/app requires HTTPS for Keycloak PKCE login). Accept the browser's one-time certificate warning (**Advanced -> Proceed**) to open the app.

What `setup-ec2-ubuntu.sh` does:
1. Installs Docker Engine, Docker Compose v2, `ufw`, `git`, `openssl`, and `gzip`.
2. Enables UFW firewall allowing only ports `22`, `80`, and `443`.
3. Creates a 4 GB swap file on instances with less than 7.5 GB RAM.
4. Generates `/opt/lankahealthchain/.env.ec2` (from `.env.ec2.example`) with unique random passwords and signing secrets.
5. Generates `private/keycloak-import/lankahealthchain-realm.json` using `scripts/deploy/generate-ec2-realm.mjs`.
6. Builds the Docker images, initializes PostgreSQL, applies Prisma migrations, optionally seeds synthetic demo records (`--seed-demo`), and starts all containers behind Caddy HTTPS.

## 3. How Old Database Data Is Preserved on Every `git push`

Every automatic deployment runs `scripts/deploy/ec2-deploy.sh`, which guarantees existing data is preserved:

1. **Named Docker volumes** in `infrastructure/docker/compose.ec2.yml`:
   - `lhc_pgdata`: stores all four PostgreSQL databases (`lankahealthchain_core`, `hospital_northern`, `hospital_jaffna`, `hospital_venus`).
   - `lhc_keycloak_data`: stores Keycloak realms, users, and sessions.
   - `lhc_cardano_batches`: stores prepared Merkle batch artifacts.
   - `lhc_caddy_data` / `lhc_caddy_config`: stores TLS certificates.
2. **Pre-migration SQL backup**: before rebuilding or migrating, `ec2-deploy.sh` runs `pg_dumpall` and saves a compressed backup in `/opt/lankahealthchain/backups/pg-backup-YYYYMMDD-HHMMSS.sql.gz` (retaining the latest 7 backups).
3. **Non-destructive migrations**: the `migrate` job runs `prisma migrate deploy` only (never `migrate reset`, never `down -v`, and never re-running demo seed overwrites during CI/CD pushes).
4. **Zero-wipe container recreation**: `docker compose ... up -d --remove-orphans` replaces only containers whose code/image changed while keeping `lhc_pgdata` and `lhc_keycloak_data` mounted intact.

## 4. GitHub Actions CI/CD Secrets Setup

In your GitHub repository go to **Settings -> Secrets and variables -> Actions** and add:

| Secret Name | Required | Example / Value |
|---|---|---|
| `EC2_HOST` | Yes | EC2 Public IP or DNS (e.g. `13.234.56.78`) |
| `EC2_USER` | Yes | `ubuntu` |
| `EC2_SSH_KEY` | Yes | Contents of your EC2 `.pem` private key (`-----BEGIN ... KEY-----`) |
| `EC2_PORT` | No | `22` (default) |
| `EC2_APP_DIR` | No | `/opt/lankahealthchain` (default) |

Once added, every push to `main` triggers `.github/workflows/deploy-ec2.yml`:
1. `verify` runs config audit, unit tests, protocol tests, syntax checks, docs checks, build, and typecheck.
2. `deploy` connects via SSH to Ubuntu EC2 and executes `bash /opt/lankahealthchain/scripts/deploy/ec2-deploy.sh`.
3. The deploy job checks Keycloak discovery, applies the `lankahealthchain` login theme and display name to the existing realm, and verifies the browser client can render the branded sign-in form for the admin portal redirect. Keycloak skips startup imports for realms that already exist. This step uses the current master-realm administrator configured in EC2's private `.env.ec2`. Existing accounts and passwords are preserved.

To verify the live login, open a portal on the public HTTPS URL and choose **Sign in with Keycloak**. The branded LankaHealthChain form should appear. When `EC2_ENABLE_DEMO_USERS=true` in the server's private `.env.ec2`, expand **Demo login details** to see the short demo usernames. This setting also controls which users are included in a fresh realm import. It does not create or reset users in an existing realm.

Password recovery is available to every role through **Forgot password** on the Keycloak sign-in form. Before the first deployment, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_IMPLICIT_TLS`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM` in `.env.ec2`; the deployment realm generator embeds those settings in the private Keycloak import. After changing SMTP settings on an existing installation, update the realm's email settings in the Keycloak admin console (or re-import into a new realm). Keep SMTP credentials private.

On an EC2 instance holding only synthetic data, set `EC2_PUBLIC_DEMO_PASSWORD` in `.env.ec2` to a shared password chosen for public display. Use 12–64 characters from letters, digits, and `._!~-`. Keep `EC2_ENABLE_DEMO_USERS=true`, `CONSENT_MODE=local-demo`, and `RESEARCH_MODE=synthetic-demo`. On deployment, Keycloak checks the six existing seeded accounts, sets the shared password where needed, and verifies each account can use it. Anyone visiting the demo can use the listed roles, including demo Network Admin. To withdraw shared access, clear the setting, redeploy, and rotate the six demo passwords in Keycloak.

With shared access disabled, initial setup uses the separate `LHC_DEMO_*_PASSWORD` values in `.env.ec2`. A Keycloak administrator can check or reset an existing account under **lankahealthchain → Users → select the demo account → Credentials**. Use the `master` realm administrator credential only for Keycloak administration.

For the Cardano demo, the shared Doctor and Network Admin logins can view integrity evidence and batch status. Keep `CARDANO_NETWORK=preprod` and use the dedicated Cardano signer with `COMPOSE_PROFILES=cardano-signer` for automatic submissions. Configure the signer's Keycloak subject in `CARDANO_OPERATOR_SUBJECTS` and keep its credential files on EC2. Public demo credentials are incompatible with granting a shared account direct signing privileges. [Cardano signer setup](../../contracts/cardano/README.md#automatic-preprod-signing)

## 5. Useful Operations on EC2

```bash
cd /opt/lankahealthchain

# Check container status
docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml ps

# View logs
docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml logs -f --tail=100 api frontend caddy

# Manual backup
docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml exec -T postgres \
  pg_dumpall -U bootstrap_admin | gzip > backups/manual-$(date +%Y%m%d-%H%M%S).sql.gz

# Restore from a backup (stops app services first, restores SQL, restarts)
docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml stop api hospital-northern hospital-jaffna hospital-venus anchor-worker
gunzip -c backups/pg-backup-YYYYMMDD-HHMMSS.sql.gz | \
  docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml exec -T postgres psql -U bootstrap_admin -d postgres
docker compose --env-file .env.ec2 -f infrastructure/docker/compose.ec2.yml up -d
```

> **Note on `NODE_ENV`:** `.env.ec2.example` defaults to `NODE_ENV=staging` so the compiled NestJS API can serve the interactive local-demo consent flow (`CONSENT_MODE=local-demo`) and internal Docker hospital endpoints while Caddy serves public HTTPS (`https://...`) to the Next.js frontend and Keycloak.
