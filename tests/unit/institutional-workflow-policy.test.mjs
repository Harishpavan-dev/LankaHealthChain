import test from 'node:test';
import assert from 'node:assert/strict';
import { hospitalTransitions, referralTransition } from '../../backend/packages/shared/src/workflow-policy.ts';
import { bindFhirPatient, validateDemoClinicalWrite } from '../../backend/packages/shared/src/fhir.ts';
import { validateRequestedTypes } from '../../backend/packages/shared/src/authorization.ts';

test('hospital lifecycle requires an approval before first activation', () => {
  assert.equal(hospitalTransitions.PENDING.includes('ACTIVE'), false);
  assert.equal(hospitalTransitions.APPROVED.includes('ACTIVE'), true);
  assert.equal(hospitalTransitions.ACTIVE.includes('SUSPENDED'), true);
  assert.deepEqual(hospitalTransitions.REJECTED, []);
});

test('referral transitions are restricted to the patient, sending clinician, and receiving clinician', () => {
  assert.equal(referralTransition('PATIENT_REVIEW', 'DESTINATION', 'ACCEPTED'), null);
  assert.equal(referralTransition('PATIENT_REVIEW', 'SOURCE', 'SHARED'), null);
  assert.equal(referralTransition('PATIENT_REVIEW', 'PATIENT', 'SHARED'), 'SHARED');
  assert.equal(referralTransition('SHARED', 'DESTINATION', 'ACCEPTED'), 'ACCEPTED');
  assert.equal(referralTransition('ACCEPTED', 'SOURCE', 'CANCELLED'), null);
  assert.equal(referralTransition('ACCEPTED', 'DESTINATION', 'CLOSED'), 'CLOSED');
});

test('FHIR Encounter and scoped DocumentReference use the hospital patient binding', () => {
  const encounter = bindFhirPatient({
    id: 'encounter', resourceType: 'Encounter', status: 'finished',
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' },
    reasonCode: [{ text: 'Synthetic consultation' }],
  }, 'opaque-patient');
  assert.equal(validateDemoClinicalWrite(encounter), true);
  assert.equal(validateDemoClinicalWrite({ ...encounter, class: { code: 'AMB' } }), false);
  const data = Buffer.from('%PDF-1.4\n%%EOF\n');
  const attachment = { data: data.toString('base64'), size: data.length, contentType: 'application/pdf' };
  const document = bindFhirPatient({
    id: 'document', resourceType: 'DocumentReference', status: 'current', content: [{ attachment }],
  }, 'opaque-patient');
  assert.equal(validateDemoClinicalWrite(document), true);
  assert.equal(validateDemoClinicalWrite({ ...document, content: [{ attachment: { ...attachment, url: 'https://example.invalid' } }] }), false);
  assert.equal(validateDemoClinicalWrite({ ...document, content: [{ attachment: { ...attachment, size: 100 } }] }), false);
  assert.equal(validateDemoClinicalWrite({ ...document, content: [{ attachment: { ...attachment, contentType: 'text/html' } }] }), false);
  assert.equal(validateRequestedTypes(['Encounter', 'DocumentReference']), true);
});
