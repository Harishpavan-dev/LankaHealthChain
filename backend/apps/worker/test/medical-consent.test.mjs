import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ed25519 } from '@noble/curves/ed25519.js';
import { createCircuitContext, createConstructorContext, sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { ZswapSecretKeys } from '@midnightntwrk/midnight-js-protocol/v9';
import { decisionMessage } from '@lhc/shared/midnight-consent';

const directory = resolve(process.env.MIDNIGHT_ARTIFACT_DIR ??
  fileURLToPath(new URL('../managed/medical-consent', import.meta.url)));
const { Contract, pureCircuits, ledger } = await import(pathToFileURL(resolve(directory, 'contract/index.js')).href);

function asSignature(raw) {
  return { r: ed25519.Point.fromBytes(raw.subarray(0, 32)).toAffine(),
    s: BigInt('0x' + Buffer.from(raw.subarray(32)).reverse().toString('hex')) };
}

test('compiled Compact enforces issuer, patient signature, scope, replay, expiry and revocation', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicBytes = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const point = ed25519.Point.fromBytes(publicBytes).toAffine();
  const issuer = randomBytes(32);
  const key = randomBytes(32);
  const scope = randomBytes(32);
  const address = sampleContractAddress();
  const coinPublicKey = ZswapSecretKeys.fromSeed(randomBytes(32)).coinPublicKey;
  const now = Math.floor(Date.now() / 1000);
  const expiry = now + 3600;
  const action = Buffer.alloc(32);
  action.write('lhc:grant:v1');
  const message = decisionMessage('grant', address, key.toString('hex'), scope.toString('hex'), expiry);
  assert.deepEqual(Buffer.from(pureCircuits.decisionMessage(action, Buffer.from(address, 'hex'), key, scope, BigInt(expiry))), message);
  let issuerWitness = Buffer.alloc(32, 2);
  let signature = asSignature(sign(null, randomBytes(32), privateKey));
  let witnessPoint = point;
  const contract = new Contract({
    issuerSecret: () => [undefined, issuerWitness],
    patientKey: () => [undefined, witnessPoint],
    patientSignature: () => [undefined, signature],
  });
  const initial = await contract.initialState(createConstructorContext(undefined, coinPublicKey),
    createHash('sha256').update(issuer).digest());
  let state = initial.currentContractState;
  async function call(circuitId, args, time = now) {
    const context = createCircuitContext({
      circuitId, contractAddress: address, coinPublicKeyOrZswapState: coinPublicKey, contractState: state,
      privateState: undefined, time,
    });
    const result = await contract.circuits[circuitId](context, ...args);
    state = result.context.callContext.currentQueryContext.state;
  }
  await assert.rejects(call('createRequest', [key, scope, BigInt(expiry)]), /Invalid issuer/);
  issuerWitness = issuer;
  await call('createRequest', [key, scope, BigInt(expiry)]);
  assert.equal(ledger(state).requests.lookup(key).status, 1n);
  await assert.rejects(call('createRequest', [key, scope, BigInt(expiry)]), /already exists/);
  await assert.rejects(call('verifyConsent', [key, scope]), /inactive/);
  await assert.rejects(call('grantConsent', [key]), /Invalid patient signature/);
  signature = asSignature(sign(null, message, privateKey));
  witnessPoint = ed25519.Point.BASE.toAffine();
  await assert.rejects(call('grantConsent', [key]), /Wrong patient key/);
  witnessPoint = point;
  await assert.rejects(call('grantConsent', [key], expiry + 1), /expired/);
  await call('grantConsent', [key]);
  await call('verifyConsent', [key, scope]);
  await assert.rejects(call('verifyConsent', [key, Buffer.alloc(32)]), /inactive/);
  await assert.rejects(call('verifyConsent', [key, scope], expiry + 1), /expired/);
  await assert.rejects(call('revokeConsent', [key]), /Invalid patient signature/);
  signature = asSignature(sign(null, decisionMessage('revoke', address, key.toString('hex'), scope.toString('hex'), expiry), privateKey));
  await call('revokeConsent', [key]);
  assert.equal(ledger(state).requests.lookup(key).status, 3n);
  await assert.rejects(call('grantConsent', [key]), /already decided/);
  await assert.rejects(call('revokeConsent', [key]), /not active/);
  await assert.rejects(call('verifyConsent', [key, scope]), /inactive/);
});
