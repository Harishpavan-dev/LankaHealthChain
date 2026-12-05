import assert from 'node:assert/strict';
import test from 'node:test';
import { labReportResource, readLabReport } from '../../frontend/src/lib/lab-report.ts';

test('structured lab corrections retain FHIR fields outside the form', () => {
  const original = {
    resourceType: 'DiagnosticReport',
    id: 'synthetic-report',
    status: 'amended',
    code: { text: 'Original title', coding: [{ system: 'urn:synthetic:lab', code: 'demo' }] },
    conclusion: 'Original result',
    meta: { versionId: '1' },
    result: [{ reference: 'Observation/synthetic-result' }],
  };
  const corrected = labReportResource({ title: ' Corrected title ', conclusion: ' Corrected result ' }, original);

  assert.deepEqual(corrected, {
    ...original,
    code: { ...original.code, text: 'Corrected title' },
    conclusion: 'Corrected result',
  });
  assert.deepEqual(readLabReport(corrected), { title: 'Corrected title', conclusion: 'Corrected result', status: 'amended' });
  assert.equal(original.conclusion, 'Original result');
});

test('a lab correction can clear the optional conclusion', () => {
  const original = labReportResource({ title: 'Synthetic report', conclusion: 'Original result' });
  const corrected = labReportResource({ title: 'Synthetic report', conclusion: ' ' }, original);

  assert.deepEqual(corrected, { resourceType: 'DiagnosticReport', status: 'final', code: { text: 'Synthetic report' } });
  assert.deepEqual(readLabReport(corrected), { title: 'Synthetic report', conclusion: '', status: 'final' });
});
