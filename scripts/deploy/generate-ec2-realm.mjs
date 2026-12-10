#!/usr/bin/env node
/** Generate EC2 Keycloak realm import from .env.ec2. Never commit generated output. */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = process.argv[2] || '.env.ec2';
const input = readFileSync(join(root, envFile), 'utf8');
const env = {};
for (const line of input.split(/\r?\n/)) {
  const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
  if (match) env[match[1]] = match[2].trim();
}

function required(name) {
  const value = env[name];
  if (!value || value.includes('CHANGE_')) {
    throw new Error(`Configure ${name} in ${envFile}`);
  }
  return value;
}

const webBaseUrl = required('WEB_BASE_URL');
const parsedWebUrl = new URL(webBaseUrl);
if (parsedWebUrl.origin !== webBaseUrl || !['https:', 'http:'].includes(parsedWebUrl.protocol)) {
  throw new Error('WEB_BASE_URL must be an origin URL without trailing slash');
}

const corsOrigins = required('CORS_ORIGINS')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
if (!corsOrigins.includes(webBaseUrl)) {
  throw new Error('WEB_BASE_URL must appear in CORS_ORIGINS');
}

const realm = JSON.parse(
  readFileSync(join(root, 'infrastructure/keycloak/realm-config/lankahealthchain-realm.json'), 'utf8')
);
realm.sslRequired = parsedWebUrl.protocol === 'https:' ? 'external' : 'none';
realm.loginWithEmailAllowed = true;
realm.duplicateEmailsAllowed = false;
realm.bruteForceProtected = true;
realm.resetPasswordAllowed = true;

// Keycloak owns the reset flow and sends the one-time link. SMTP settings are
// written only to the ignored generated realm import, never to client code.
const smtpHost = env.SMTP_HOST?.trim();
const smtpFrom = env.SMTP_FROM?.trim();
if (smtpHost && smtpFrom) {
  const username = env.SMTP_USERNAME?.trim() || '';
  const password = env.SMTP_PASSWORD?.trim() || '';
  const implicitTls = env.SMTP_IMPLICIT_TLS === 'true';
  const localTest = env.SMTP_LOCAL_TEST === 'true';
  realm.smtpServer = {
    host: smtpHost,
    port: String(env.SMTP_PORT || (implicitTls ? '465' : '25')),
    from: smtpFrom,
    fromDisplayName: 'LankaHealthChain',
    ssl: implicitTls ? 'true' : 'false',
    starttls: localTest ? 'false' : implicitTls ? 'false' : 'true',
    auth: username && password ? 'true' : 'false',
    ...(username ? { user: username } : {}),
    ...(password ? { password } : {}),
  };
}

const browser = realm.clients.find((c) => c.clientId === 'lhc-web');
if (!browser) throw new Error('Missing lhc-web client');
browser.redirectUris = corsOrigins.map((origin) => `${origin}/*`);
browser.webOrigins = corsOrigins;

const provisionerId = env.KEYCLOAK_PROVISIONER_CLIENT_ID || 'lhc-provisioner';
realm.clients.push({
  clientId: provisionerId,
  enabled: true,
  protocol: 'openid-connect',
  publicClient: false,
  clientAuthenticatorType: 'client-secret',
  secret: required('KEYCLOAK_PROVISIONER_CLIENT_SECRET'),
  serviceAccountsEnabled: true,
  standardFlowEnabled: false,
  directAccessGrantsEnabled: false,
});

const accountVars = {
  patient: 'LHC_DEMO_PATIENT_PASSWORD',
  doctor: 'LHC_DEMO_DOCTOR_PASSWORD',
  admin: 'LHC_DEMO_ADMIN_PASSWORD',
  hospital: 'LHC_DEMO_HOSPITAL_PASSWORD',
  auditor: 'LHC_DEMO_AUDITOR_PASSWORD',
  researcher: 'LHC_DEMO_RESEARCHER_PASSWORD',
};

const includeDemoUsers = env.EC2_ENABLE_DEMO_USERS === 'true';
if (!includeDemoUsers) {
  realm.users = [];
} else {
  for (const user of realm.users) {
    const key = accountVars[user.username];
    if (!key) continue;
    const password = required(key);
    if (password.length < 24) throw new Error(`${key} must be at least 24 characters`);
    for (const credential of user.credentials || []) {
      if (credential.type === 'password') credential.value = password;
    }
  }
}

realm.users.push({
  username: `service-account-${provisionerId}`,
  enabled: true,
  serviceAccountClientId: provisionerId,
  clientRoles: { 'realm-management': ['manage-users', 'view-realm'] },
});

if (env.CONSENT_KEYCLOAK_CLIENT_SECRET) {
  const clientId = env.CONSENT_KEYCLOAK_CLIENT_ID || 'lhc-consent-email';
  realm.clients.push({
    clientId, enabled: true, protocol: 'openid-connect', publicClient: false, clientAuthenticatorType: 'client-secret',
    secret: required('CONSENT_KEYCLOAK_CLIENT_SECRET'), serviceAccountsEnabled: true,
    standardFlowEnabled: false, directAccessGrantsEnabled: false,
  });
  realm.users.push({
    username: `service-account-${clientId}`, enabled: true, serviceAccountClientId: clientId,
    clientRoles: { 'realm-management': ['view-users'] },
  });
}

const targetDir = join(root, 'private', 'keycloak-import');
mkdirSync(targetDir, { recursive: true, mode: 0o700 });
const tempFile = join(targetDir, `.realm-${randomUUID()}.tmp`);
try {
  writeFileSync(tempFile, JSON.stringify(realm, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(tempFile, join(targetDir, 'lankahealthchain-realm.json'));
} finally {
  rmSync(tempFile, { force: true });
}

console.log(`Generated EC2 Keycloak realm import for ${webBaseUrl} (demo users: ${includeDemoUsers}).`);
