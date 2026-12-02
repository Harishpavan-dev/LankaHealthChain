import assert from 'node:assert/strict';
import test from 'node:test';
import { canReadObservation, initialJourney, journeyReducer } from '../../frontend/src/lib/landing-journey.ts';
import { buildTree, generateCommitments, hex, verifyDocument } from '../../frontend/src/lib/landing-merkle.ts';
import { computeCommitment } from '../../backend/packages/shared/src/crypto.ts';
import { makeMerkleBatch } from '../../backend/packages/shared/src/merkle.ts';

const reachRequest = ['create', 'fragment', 'connect', 'request'];
const run = (state, ...types) => types.reduce((next, type) => journeyReducer(next, { type }), state);

test('the patient journey rejects stage jumps and grants no read after a denial', () => {
  const pending = run(initialJourney, ...reachRequest);
  assert.equal(pending.consent, 'pending');
  assert.deepEqual(journeyReducer(pending, { type: 'view', index: 8 }), pending);
  assert.deepEqual(run(pending, 'exchange'), pending);
  const denied = run(pending, 'deny');
  assert.equal(denied.consent, 'denied');
  assert.equal(canReadObservation(denied), false);
  assert.deepEqual(run(denied, 'approve', 'check', 'exchange'), denied);
  assert.equal(run(denied, 'retry', 'request').consent, 'pending');
});

test('a permitted read is visible only after the checks and blocks again after revocation', () => {
  const approved = run(initialJourney, ...reachRequest, 'approve');
  assert.equal(canReadObservation(approved), false);
  assert.equal(canReadObservation(run(approved, 'check', 'exchange')), false);
  const verified = run(approved, 'check', 'exchange', 'integrity');
  assert.equal(canReadObservation(verified), true);
  const revoked = run(verified, 'continue', 'revoke', 'try-revoked');
  assert.equal(canReadObservation(journeyReducer(revoked, { type: 'view', index: 8 })), false);
  assert.match(revoked.feedback, /blocked/);
  assert.equal(run(revoked, 'restart').step, 0);
});

test('the browser Merkle example matches backend commitments and rejects changed revisions', async () => {
  const commitments = await generateCommitments();
  const expected = commitments.map(({ document, nonce, hash }) => {
    const reference = computeCommitment(document, hex(nonce));
    assert.equal(hex(hash), reference);
    return reference;
  });
  const tree = await buildTree(commitments);
  assert.equal(hex(tree.layers.at(-1)[0]), makeMerkleBatch(expected).root);
  for (const { document } of commitments) {
    assert.equal(await verifyDocument(tree, document.id, false), true);
    assert.equal(await verifyDocument(tree, document.id, true), false);
  }
  assert.equal(await verifyDocument(tree, 'unknown-record', false), false);
});
