#!/usr/bin/env node
/**
 * One-command cross-platform local launcher for LankaHealthChain.
 * Initializes .env + Keycloak realm if missing, starts the Docker Compose stack,
 * and waits until the API and Next.js frontend are ready.
 *
 * Usage:
 *   node scripts/start-demo.mjs          # Setup (if needed), build, start, and wait
 *   node scripts/start-demo.mjs --stop   # Stop containers (preserves database volumes)
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = new Set(process.argv.slice(2));
const composeArgs = [
  'compose',
  '--env-file', '.env',
  '-f', 'infrastructure/docker/compose.yml',
  '-f', 'infrastructure/docker/compose.app.yml',
];

function fail(message) {
  console.error(`\nERROR: ${message}`);
  process.exit(1);
}

function run(command, commandArgs, inherit = true) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: inherit ? 'inherit' : 'pipe',
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

function readEnv() {
  if (!existsSync(`${root}/.env`)) return {};
  const map = {};
  for (const line of readFileSync(`${root}/.env`, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match) map[match[1]] = match[2].trim();
  }
  return map;
}

async function waitForUrl(url, label, timeoutMs = 240_000) {
  const deadline = Date.now() + timeoutMs;
  process.stdout.write(`Waiting for ${label} (${url})`);
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        console.log(' ready!');
        return true;
      }
    } catch {
      // Service is still starting.
    }
    process.stdout.write('.');
    await delay(3000);
  }
  console.log(' timed out.');
  return false;
}

if (run('docker', ['info'], false).status !== 0) {
  fail('Docker is not running. Please install/start Docker Desktop (or Docker Engine) and retry.');
}
if (run('docker', ['compose', 'version'], false).status !== 0) {
  fail('Docker Compose v2 is required (`docker compose`).');
}

if (args.has('--stop') || args.has('down')) {
  if (!existsSync(`${root}/.env`)) {
    console.log('No .env found; nothing to stop.');
    process.exit(0);
  }
  const stopped = run('docker', [...composeArgs, 'down']);
  process.exit(stopped.status ?? 0);
}

console.log('==> Step 1: Checking local .env and Keycloak realm...');
const setup = run(process.execPath, ['scripts/setup-local.mjs']);
if (setup.status !== 0) fail('Local setup failed.');

const env = readEnv();
const apiPort = env.PORT || '3000';
const webPort = env.NEXT_PORT || '3001';
const kcPort = env.KEYCLOAK_HOST_PORT || '8080';

console.log('\n==> Step 2: Starting Docker Compose stack...');
const upArgs = [...composeArgs, 'up', '-d'];
if (!args.has('--no-build')) upArgs.push('--build');
const up = run('docker', upArgs);
if (up.status !== 0) fail('Docker Compose failed to start.');

console.log('\n==> Step 3: Waiting for services to become healthy...');
const apiOk = await waitForUrl(`http://127.0.0.1:${apiPort}/api/v1/health/ready`, 'Core API');
const webOk = await waitForUrl(`http://127.0.0.1:${webPort}/`, 'Next.js Frontend');
if (!apiOk || !webOk) {
  console.error('\nCheck logs with:');
  console.error('  docker compose --env-file .env -f infrastructure/docker/compose.yml -f infrastructure/docker/compose.app.yml logs --tail=80 api frontend');
  process.exit(1);
}

console.log(`
LankaHealthChain is running!

  Web App:         http://localhost:${webPort}
  Patient Portal:  http://localhost:${webPort}/patient
  Doctor Portal:   http://localhost:${webPort}/doctor
  Network Admin:   http://localhost:${webPort}/admin
  Hospital Admin:  http://localhost:${webPort}/hospital-admin
  Auditor Portal:  http://localhost:${webPort}/auditor
  Researcher:      http://localhost:${webPort}/researcher
  API Docs:        http://localhost:${apiPort}/api/docs
  Keycloak:        http://localhost:${kcPort}

Demo usernames: patient, doctor, admin, hospital, auditor, researcher
Demo passwords: see LHC_DEMO_*_PASSWORD in .env

To stop: node scripts/start-demo.mjs --stop
`);
