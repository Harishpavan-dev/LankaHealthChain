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
  async function call(method, path, token, body, statuses = [method === 'POST' ? 201 : 200], hospitalId) {
    const response = await fetch(api + '/api/v1' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(40_000),
      headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}),
        ...(hospitalId ? { 'X-Hospital-Id': hospitalId } : {}) },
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
    const pending = (await call('POST', '/admin/hospitals', network, {
      code: config.code, name: config.code, registrationNumber: config.code.toUpperCase(),
      adminFirstName: 'Demo', adminLastName: 'Operator', adminEmail: config.email,
    })).data;
    const lifecycle = '/admin/hospitals/' + pending.id + '/lifecycle';
    await call('PATCH', lifecycle, network, { status: 'APPROVED' });
    const { data: { hospital: data, invitation: firstInvitation } } = await call('PATCH', lifecycle, network, {
      status: 'ACTIVE',
    });
    assert.match(data.id, /^[a-f0-9-]{36}$/);
    assert.equal(data.active, true);
    let invitation = firstInvitation;
    if (rotate) {
      invitation = (await call('POST', `/admin/hospitals/${data.id}/admin-invitation`, network)).data;
      await activate(firstInvitation, [404]);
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
    await call('PATCH', prefix + '/doctors/' + data.id, hospital.token, { verified: true, active: true }, [400]);
    await call('PATCH', prefix + '/doctors/' + data.id, hospital.token, {
      displayName: 'Verified Doctor', licenseNumber: 'TEST-001', licenseReviewed: true, verified: true, active: true,
    });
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
  const latest = (await call('GET', '/patients/me/timeline/page?view=latest', patient)).data;
  assert.deepEqual(latest.items.map(item => item.id), [revised.revisionId]);
  const corrected = (await call('GET', '/patients/me/records/' + latest.items[0].id, patient)).data;
  assert.equal(corrected.resource.valueQuantity.value, 125);
  const history = (await call('GET', '/patients/me/timeline/page?view=all', patient)).data;
  assert.deepEqual(new Set(history.items.map(item => item.id)), new Set([created.id, revised.revisionId]));
  const afterOriginal = (await call('GET', `/patients/me/timeline/page?view=latest&cursor=${created.id}`, patient)).data;
  assert.deepEqual(afterOriginal, { items: [], nextCursor: null });
  await call('GET', '/patients/me/timeline/page?view=unknown', patient, undefined, [400]);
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
  await call('PATCH', '/admin/hospitals/' + receiving.id + '/lifecycle', network, { status: 'INACTIVE' });
  await call('POST', '/patients/search', requester.token, identity, [403]);
  assert.ok((await call('GET', '/admin/hospitals', network)).data.items.some(item => item.id === receiving.id && !item.active));
  await call('PATCH', '/admin/hospitals/' + receiving.id + '/lifecycle', network, { status: 'ACTIVE' });
  assert.equal((await call('POST', '/patients/search', requester.token, identity)).data.existingPatientId, patientId);

  const reviewEmail = `review-${suite}@example.invalid`;
  const application = (await call('POST', '/admin/hospitals', network, {
    name: 'Review Hospital ' + suite, registrationNumber: 'QA-' + suite, adminEmail: reviewEmail,
    adminFirstName: 'Review', adminLastName: 'Operator',
  })).data;
  const lifecycle = '/admin/hospitals/' + application.id + '/lifecycle';
  assert.equal(application.operationalStatus, 'PENDING');
  await call('PATCH', lifecycle, network, { status: 'ACTIVE' }, [409]);
  assert.equal((await call('GET', '/admin/hospitals?status=PENDING&q=' + suite, network)).data.items[0].id, application.id);
  await call('PATCH', lifecycle, network, { status: 'APPROVED' });
  const activated = (await call('PATCH', lifecycle, network, { status: 'ACTIVE' })).data;
  assert.equal(activated.hospital.active, true);
  await activate(activated.invitation);
  const reviewedAdmin = await login(reviewEmail);
  await call('PATCH', lifecycle, network, { status: 'SUSPENDED' });
  assert.equal((await call('GET', '/hospital-admin/hospitals', reviewedAdmin)).data.length, 0);
  await call('PATCH', lifecycle, network, { status: 'ACTIVE' });
  assert.equal((await call('GET', '/hospital-admin/hospitals', reviewedAdmin)).data[0].hospital.id, application.id);

  await call('PATCH', author.prefix + '/doctors/' + author.id, source.token, { active: true });
  const department = (await call('POST', author.prefix + '/departments', source.token, { code: 'outpatients', name: 'Outpatients' })).data;
  await call('PATCH', requester.prefix + '/departments/' + department.id, receiving.token, { active: false }, [404]);
  await call('PATCH', requester.prefix + '/doctors/' + requester.id, receiving.token, { departmentId: department.id }, [404]);
  await call('PATCH', author.prefix + '/doctors/' + author.id, source.token, {
    departmentId: department.id, licenseNumber: 'TEST-001', licenseReviewed: true, specialty: 'Family medicine',
  });
  const staffList = (await call('GET', author.prefix + '/doctors/page', source.token)).data;
  assert.equal(staffList.items.find(row => row.id === author.id).department.name, 'Outpatients');

  const referral = { id: randomUUID(), patientId, destinationHospitalId: receiving.id, category: 'CONSULTATION' };
  assert.equal((await call('POST', '/referrals', author.token, referral)).data.status, 'PATIENT_REVIEW');
  assert.equal((await call('POST', '/referrals', author.token, referral)).data.id, referral.id);
  assert.equal((await call('GET', '/referrals', requester.token)).data.items.length, 0);
  await call('PATCH', '/referrals/' + referral.id, requester.token, { decision: 'ACCEPTED' }, [404]);
  await call('PATCH', '/patients/me/referrals/' + referral.id, patient, { decision: 'SHARED' });
  assert.equal((await call('GET', '/referrals', requester.token)).data.items[0].status, 'SHARED');
  await call('PATCH', '/referrals/' + referral.id, requester.token, { decision: 'ACCEPTED' });
  await call('PATCH', '/referrals/' + referral.id, requester.token, { decision: 'CLOSED' });

  const subject = JSON.parse(Buffer.from(author.token.split('.')[1], 'base64url')).sub;
  const membership = (await call('POST', requester.prefix + '/doctors', receiving.token, {
    authSubject: subject, displayName: 'Visiting clinician',
  })).data;
  await call('PATCH', requester.prefix + '/doctors/' + membership.id, receiving.token, { active: true, verified: true });
  assert.equal((await call('GET', '/doctors/me/hospitals', author.token)).data.items.length, 2);
  await call('GET', '/referrals', author.token, undefined, [400]);
  await call('GET', '/referrals', author.token, undefined, [403], application.id);
  assert.equal((await call('GET', '/referrals', author.token, undefined, [200], source.id)).data.items[0].direction, 'OUTGOING');
  assert.equal((await call('GET', '/referrals', author.token, undefined, [200], receiving.id)).data.items[0].direction, 'INCOMING');

  const encounter = { resourceType: 'Encounter', status: 'finished',
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' }, reasonCode: [{ text: 'Synthetic consultation' }] };
  const stored = (await call('POST', '/records', author.token, { patientId, resource: encounter }, [201], source.id)).data;
  assert.equal((await call('GET', '/patients/me/records/' + stored.id, patient)).data.resource.resourceType, 'Encounter');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9kAAAAAASUVORK5CYII=';
  const attachment = { contentType: 'image/png', size: Buffer.from(png, 'base64').length, data: png };
  const document = { resourceType: 'DocumentReference', status: 'current', content: [{ attachment }] };
  await call('POST', '/records', author.token, { patientId,
    resource: { ...document, content: [{ attachment: { ...attachment, url: 'https://example.invalid' } }] },
  }, [400], source.id);
  const attached = (await call('POST', '/records', author.token, { patientId, resource: document }, [201], source.id)).data;
  assert.equal((await call('GET', '/patients/me/records/' + attached.id, patient)).data.resource.content[0].attachment.data, png);
  const { updatedAt } = (await call('GET', '/patients/me/profile', patient)).data;
  await call('PATCH', '/patients/me/profile', patient, { expectedUpdatedAt: updatedAt, addressLine: 'Demo address' });
  await call('PATCH', '/patients/me/profile', patient, { expectedUpdatedAt: updatedAt, addressLine: 'Older address' }, [409]);
  const notifications = (await call('GET', '/patients/me/notifications', patient)).data.items;
  assert.ok(notifications.some(item => item.kind === 'REFERRAL_CLOSED'));
  await call('PATCH', '/patients/me/notifications/' + notifications[0].id, patient);

  const auditor = await login('auditor.demo@example.invalid', process.env.LHC_DEMO_AUDITOR_PASSWORD);
  const accessEvent = (await call('GET', '/audit/me', patient)).data.find(item => item.action === 'RECORD_ACCESS');
  assert.ok(accessEvent);
  const report = (await call('POST', '/patients/me/access-reports', patient, { eventId: accessEvent.id })).data;
  assert.equal((await call('POST', '/patients/me/access-reports', patient, { eventId: accessEvent.id })).data.id, report.id);
  await call('GET', '/security-audit/cases', patient, undefined, [403]);
  const evidence = (await call('GET', '/security-audit/events/page?action=RECORD_ACCESS&hospitalId=' + source.id, auditor)).data.items;
  assert.ok(evidence.some(item => item.id === accessEvent.id));
  assert.ok(evidence.every(item => !('patientId' in item) && !('actorSub' in item)));
  await call('PATCH', '/security-audit/cases/' + report.id, auditor, { status: 'RESOLVED', severity: 'LOW', finding: 'AUTHORIZED' });

  const researcher = await login('researcher.demo@example.invalid', process.env.LHC_DEMO_RESEARCHER_PASSWORD);
  const research = (await call('POST', '/research/requests', researcher, {
    projectName: 'Synthetic study ' + suite, purpose: 'Review fixed aggregate FHIR categories', durationDays: 5,
  })).data;
  await call('PATCH', '/admin/research-requests/' + research.id, researcher, { status: 'APPROVED' }, [403]);
  await call('PATCH', '/admin/research-requests/' + research.id, network, { status: 'APPROVED' });
  const aggregate = (await call('GET', '/research/aggregates', researcher)).data;
  assert.equal(aggregate.unit, 'PATIENTS');
  assert.ok(aggregate.resourceCounts.length > 0 && aggregate.resourceCounts.every(item => item.count >= aggregate.minimumCellSize));
  assert.ok(aggregate.resourceCounts.every(item => item.resourceType !== 'Encounter'));

  await call('PATCH', '/admin/policy', network, { requestDecisionHours: 48 });
  const timed = (await call('POST', '/access-requests', requester.token, {
    patientId, purpose: 'treatment', requestedTypes: ['Encounter'], requestedDurationMinutes: 10,
  })).data;
  assert.ok(Math.abs(Date.parse(timed.decisionDeadlineAt) - Date.parse(timed.createdAt) - 48 * 3600000) < 5000);
  await call('PATCH', '/admin/policy', network, { requestDecisionHours: 24 });
});
