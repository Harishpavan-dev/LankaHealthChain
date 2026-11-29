import test from 'node:test';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';

const enabled = process.env.LHC_ACCEPT_SYNTHETIC_WRITE === 'YES';
const loopback = (value) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname);

test('dynamic hospital onboarding, patient matching and clinical exchange over the live stack', { skip: !enabled, timeout: 180_000 }, async () => {
  const api = process.env.LHC_SMOKE_API || process.env.NEXT_PUBLIC_API_URL?.replace(/\/api\/v1\/?$/, '');
  const oidc = process.env.LHC_TEST_OIDC_ISSUER || process.env.OIDC_ISSUER;
  assert.ok(api && oidc && loopback(api) && loopback(oidc), 'The integration test requires localhost API and Keycloak');
  const suite = randomUUID().slice(0, 8);
  const password = 'Aa1!' + randomUUID();
  async function login(email, credential = password) {
    const response = await fetch(oidc + '/protocol/openid-connect/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      body: new URLSearchParams({ client_id: 'lhc-test-cli', grant_type: 'password', username: email, password: credential }),
    });
    assert.equal(response.status, 200, 'Keycloak login');
    return (await response.json()).access_token;
  }
  async function call(method, path, token, body, statuses = [method === 'POST' ? 201 : 200]) {
    const response = await fetch(api + '/api/v1' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(40_000),
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    assert.ok(statuses.includes(response.status),
      `${method} ${path.split('?')[0]} returned ${response.status} (expected ${statuses.join('/')}, request ${data.requestId || 'unknown'})`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data };
  }
  const setupToken = invitation => {
    const url = new URL(invitation.setupUrl);
    assert.equal(url.search, '');
    assert.equal(url.pathname, '/account-setup');
    assert.match(url.hash, /^#[A-Za-z0-9_-]{43}$/);
    return url.hash.slice(1);
  };
  const activate = (invitation, expected) =>
    call('POST', '/account-setup', null, { token: setupToken(invitation), password }, expected);
  const network = await login('admin@example.invalid', process.env.LHC_DEMO_ADMIN_PASSWORD);
  const east = { code: 'east-' + suite, email: `east-${suite}@example.invalid` };
  const west = { code: 'west-' + suite, email: `west-${suite}@example.invalid` };

  async function hospital(config, rotate = false) {
    const { data } = await call('POST', '/admin/hospitals', network, {
      code: config.code, name: config.code, adminFirstName: 'Demo', adminLastName: 'Operator', adminEmail: config.email,
    });
    assert.match(data.id, /^[a-f0-9-]{36}$/);
    assert.equal(data.active, true);
    let invitation = data.invitation;
    if (rotate) {
      invitation = (await call('POST', `/admin/hospitals/${data.id}/admin-invitation`, network)).data;
      await activate(data.invitation, [404]);
      const race = await Promise.all([activate(invitation, [201, 404]), activate(invitation, [201, 404])]);
      assert.deepEqual(race.map(entry => entry.status).sort(), [201, 404]);
    } else {
      await activate(invitation);
    }
    return { ...data, token: await login(config.email) };
  }
  const source = await hospital(east, true);
  const receiving = await hospital(west);
  const hospitals = (await call('GET', '/admin/hospitals', network)).data.items;
  assert.ok(hospitals.some(item => item.id === source.id));
  await call('PATCH', `/admin/hospitals/${source.id}`, network, { name: 'Updated ' + source.code, city: 'Colombo' });
  assert.equal((await call('PATCH', `/admin/hospitals/${source.id}`, network, { city: null })).data.city, null);
  await call('GET', '/admin/hospitals', source.token, undefined, [403]);

  async function doctor(hospital) {
    const prefix = '/hospital-admin/hospitals/' + hospital.code;
    const email = `doctor-${hospital.code}@example.invalid`;
    const { data } = await call('POST', prefix + '/doctor-invitations', hospital.token, {
      firstName: 'Demo', lastName: 'Doctor', email,
    });
    assert.equal(data.active, false);
    await activate(data.invitation);
    const token = await login(email);
    await call('GET', '/records/local?patientId=' + randomUUID(), token, undefined, [403]);
    await call('PATCH', prefix + '/doctors/' + data.id, hospital.token, { displayName: 'Verified Doctor', verified: true, active: true });
    return { id: data.id, token, prefix };
  }
  const author = await doctor(source);
  const requester = await doctor(receiving);
  await call('PATCH', requester.prefix + '/doctors/' + author.id, receiving.token, { active: false }, [404]);
  await call('POST', requester.prefix + '/doctor-invitations', source.token, {
    firstName: 'Outside', lastName: 'Scope', email: `outside-${suite}@example.invalid`,
  }, [403]);

  const email = `patient-${suite}@example.invalid`;
  const phone = '077' + String(randomInt(10_000_000)).padStart(7, '0');
  const identity = { givenName: 'නිමල්', familyName: 'පෙරේරා ' + suite, dateOfBirth: '1985-06-15', phone };
  assert.equal((await call('POST', author.prefix + '/patients/search', source.token, identity)).data.status, 'NO_MATCH');
  await call('POST', '/patients', author.token, { ...identity, email }, [400]);
  const attempts = await Promise.all([1, 2].map(() =>
    call('POST', '/patients', author.token, { ...identity, email, identityVerified: true }, [201, 409])));
  const patientId = attempts.find(entry => entry.status === 201)?.data.patientId;
  assert.ok(patientId);
  assert.deepEqual(attempts.map(entry => entry.status).sort(), [201, 409]);
  await call('POST', '/access-requests', requester.token, {
    patientId, purpose: 'treatment', requestedTypes: ['Observation'], requestedDurationMinutes: 15,
  }, [404]);
  const international = '+94' + phone.slice(1);
  const lookup = (await call('POST', '/patients/search', requester.token, { ...identity, phone: international })).data;
  assert.equal(lookup.existingPatientId, patientId);
  const enrolled = (await call('POST', requester.prefix + '/patients', receiving.token, {
    ...identity, phone: international, identityVerified: true, existingPatientId: patientId,
  })).data;
  assert.equal(enrolled.patientId, patientId);
  const relative = { ...identity, givenName: 'සමන්', dateOfBirth: '1992-11-25' };
  const review = (await call('POST', '/patients/search', author.token, relative)).data;
  assert.equal(review.status, 'REVIEW');
  assert.equal(review.existingPatientId, undefined);
  await call('POST', '/patients', author.token, { ...relative, identityVerified: true }, [409]);
  const separate = (await call('POST', '/patients', author.token, {
    ...relative, identityVerified: true, reviewKey: review.reviewKey, distinctReason: 'SHARED_CONTACT',
  })).data;
  assert.notEqual(separate.patientId, patientId);

  const portal = (await call('POST', `/patients/${patientId}/portal-invitation`, author.token)).data;
  await activate(portal);
  const patient = await login(email);
  const resource = { id: randomUUID(), resourceType: 'Observation', status: 'final',
    code: { text: 'Synthetic measurement' }, valueQuantity: { value: 120, unit: 'mmHg' } };
  const created = (await call('POST', '/records', author.token, { patientId, resource })).data;
  assert.equal(created.hospitalId, source.id);
  assert.equal(created.doctorId, author.id);
  assert.equal(created.recordVersion, 1);
  assert.equal((await call('POST', '/records', author.token, { patientId, resource })).data.id, created.id);
  await call('GET', '/records/local/' + created.id, requester.token, undefined, [404]);
  const revision = { expectedVersion: 1, resource: { ...resource, valueQuantity: { value: 125, unit: 'mmHg' } } };
  const revised = (await call('PATCH', '/records/' + created.id, author.token, revision)).data;
  assert.equal(revised.id, created.id);
  assert.notEqual(revised.revisionId, created.id);
  assert.equal(revised.recordVersion, 2);
  assert.equal((await call('PATCH', '/records/' + created.id, author.token, revision)).data.revisionId, revised.revisionId);
  await call('PATCH', '/records/' + created.id, author.token, { ...revision, resource }, [409]);
  await call('PATCH', '/records/' + created.id, requester.token, revision, [404]);
  const current = (await call('GET', '/records/local/' + created.id, author.token)).data;
  assert.equal(current.resource.valueQuantity.value, 125);
  assert.equal(current.resource.meta.versionId, '2');
  const own = (await call('GET', '/patients/me/records/' + created.id, patient)).data;
  assert.equal(own.resource.valueQuantity.value, 120);
  await call('GET', '/patients/me/records/' + created.id, author.token, undefined, [403]);

  const request = (await call('POST', '/access-requests', requester.token, {
    patientId, purpose: 'treatment', requestedTypes: ['Observation'], requestedDurationMinutes: 15,
  })).data;
  const requestPath = '/access-requests/' + request.id;
  await call('GET', requestPath + '/records', requester.token, undefined, [403]);
  const consent = (await call('POST', requestPath + '/approve', patient)).data;
  const exchange = (await call('GET', requestPath + '/records', requester.token)).data;
  assert.equal(exchange.length, 2);
  assert.ok(exchange.every(item => item.integrity.localHash === 'MATCH' && item.clinicalRecordId === created.id));
  await call('POST', '/consents/' + consent.id + '/revoke', patient);
  await call('GET', requestPath + '/records', requester.token, undefined, [403]);

  await call('PATCH', author.prefix + '/doctors/' + author.id, source.token, { active: false });
  await call('GET', '/records/local/' + created.id, author.token, undefined, [403]);
  await call('PATCH', '/admin/hospitals/' + receiving.id, network, { active: false });
  await call('POST', '/patients/search', requester.token, identity, [403]);
  assert.ok((await call('GET', '/admin/hospitals', network)).data.items.some(item => item.id === receiving.id && !item.active));
  await call('PATCH', '/admin/hospitals/' + receiving.id, network, { active: true });
  assert.equal((await call('POST', '/patients/search', requester.token, identity)).data.existingPatientId, patientId);
});
