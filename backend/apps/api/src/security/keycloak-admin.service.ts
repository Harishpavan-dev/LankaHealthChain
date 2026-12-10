import { ConflictException, Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { configuredHttpBase } from '@lhc/shared/runtime-config';

type AccountRole = 'hospital_admin' | 'doctor' | 'patient';
type KeycloakUser = { id: string; enabled: boolean; email: string; requiredActions?: string[] };
type Token = { access_token: string };

@Injectable()
export class KeycloakAdminService {
  private get realmUrl() {
    const issuer = process.env.OIDC_ISSUER;
    if (!issuer) throw new ServiceUnavailableException('Keycloak is not configured');
    const internalIssuer = process.env.OIDC_JWKS_URL?.match(/^(.*)\/protocol\/openid-connect\/certs$/)?.[1];
    return configuredHttpBase(process.env.KEYCLOAK_INTERNAL_ISSUER || internalIssuer || issuer,
      'KEYCLOAK_INTERNAL_ISSUER', process.env.NODE_ENV === 'production', true);
  }

  private async request(url: URL, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(4000) });
    } catch {
      throw new ServiceUnavailableException('Keycloak is temporarily unavailable');
    }
  }

  private async authenticated() {
    const clientId = process.env.KEYCLOAK_PROVISIONER_CLIENT_ID;
    const clientSecret = process.env.KEYCLOAK_PROVISIONER_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new ServiceUnavailableException('Account provisioning is not configured');
    const realm = this.realmUrl;
    const response = await this.request(new URL(realm.href.replace(/\/$/, '') + '/protocol/openid-connect/token'), {
      method: 'POST', body: new URLSearchParams({
        grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret,
      }),
    });
    if (!response.ok) throw new ServiceUnavailableException('Keycloak provisioning authentication failed');
    const { access_token: token } = await response.json() as Token;
    const match = /^(.*)\/realms\/([^/]+)\/?$/.exec(realm.pathname);
    if (!match || !token) throw new ServiceUnavailableException('Invalid Keycloak provisioning configuration');
    const endpoint = new URL(`${match[1]}/admin/realms/${match[2]}/`, realm);
    return (path: string, method = 'GET', body?: unknown) => this.request(new URL(path, endpoint), {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async stage(email: string, firstName: string, lastName: string, role: AccountRole, scope: string) {
    const request = await this.authenticated();
    // Realm email uniqueness prevents a different scope from claiming this login.
    const username = 'lhc-' + createHash('sha256').update(JSON.stringify([role, scope, email])).digest('hex');
    const lookup = async () => {
      const response = await request(`users?exact=true&username=${username}`);
      if (!response.ok) throw new ServiceUnavailableException('Keycloak user lookup failed');
      const users = await response.json() as KeycloakUser[];
      return users[0];
    };
    let user = await lookup();
    if (!user) {
      const created = await request('users', 'POST', {
        username, email, firstName, lastName, enabled: false,
      });
      if (created.ok || created.status === 409) user = await lookup();
      else throw new ServiceUnavailableException('Keycloak account creation failed');
    }
    if (!user || user.enabled || user.email !== email) {
      throw new ConflictException('This email is already associated with a login or another invitation');
    }
    const staffRequiresOtp = role !== 'patient' && process.env.KEYCLOAK_REQUIRE_STAFF_TOTP === 'true';
    const requiredActions = user.requiredActions ?? [];
    const requiredAction = staffRequiresOtp ? 'CONFIGURE_TOTP' :
      role === 'patient' && process.env.CONSENT_MODE === 'midnight' ? 'VERIFY_EMAIL' : null;
    if (requiredAction && !requiredActions.includes(requiredAction)) {
      const updated = await request(`users/${encodeURIComponent(user.id)}`, 'PUT', {
        requiredActions: [...requiredActions, requiredAction],
      });
      if (!updated.ok) throw new ServiceUnavailableException('Keycloak account verification could not be configured');
    }
    const roleResponse = await request(`roles/${role}`);
    if (!roleResponse.ok) throw new ServiceUnavailableException('Keycloak role lookup failed');
    const mapped = await request(`users/${encodeURIComponent(user.id)}/role-mappings/realm`, 'POST', [await roleResponse.json()]);
    if (!mapped.ok) throw new ServiceUnavailableException('Keycloak role assignment failed');
    return user.id;
  }

  async activate(subject: string, password: string) {
    const request = await this.authenticated();
    const path = `users/${encodeURIComponent(subject)}`;
    const credential = await request(`${path}/reset-password`, 'PUT', { type: 'password', value: password, temporary: false });
    if (credential.status === 400) throw new UnprocessableEntityException('Password did not meet the Keycloak password policy');
    if (!credential.ok) throw new ServiceUnavailableException('Keycloak password setup failed');
    const enabled = await request(path, 'PUT', { enabled: true });
    if (!enabled.ok) throw new ServiceUnavailableException('Keycloak account activation failed');
  }
}
