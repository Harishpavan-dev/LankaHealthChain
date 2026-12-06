import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { cardanoAnchorMetadata, makeMerkleBatch } from '../../backend/packages/shared/src/merkle.ts';
import { preprodClient, preprodConfig, readPreprodAnchor } from '../../backend/packages/shared/src/cardano-verification.ts';

const api = createRequire(new URL('../../backend/apps/api/package.json', import.meta.url));
const databaseUrl = process.env.LHC_CARDANO_DB_TEST_URL;
const offline = process.env.LHC_CARDANO_LOCAL_TESTS === 'YES';
const liveHash = process.env.LHC_CARDANO_LIVE_TX_HASH;
const slot = 14_000_000;
const protocol = { minFeeA: 44, minFeeB: 155381, coinsPerUtxoSize: 4310 };

async function walletFixture() {
  const mesh = api('@meshsdk/core-cst');
  await mesh.Crypto.ready();
  const privateKey = '55'.repeat(32);
  const paymentHash = mesh.buildEd25519PrivateKeyFromSecretKey(privateKey).toPublic().hash().hex();
  const address = mesh.buildEnterpriseAddress(0, mesh.Hash28ByteBase16(paymentHash)).toAddress().toBech32();
  const txHash = randomBytes(32).toString('hex');
  const amount = [{ unit: 'lovelace', quantity: '10000000' }];
  const utxo = mesh.toTxUnspentOutput({ input: { txHash, outputIndex: 0 }, output: { address, amount } }).toCbor();
  function witness(unsigned, key = privateKey) {
    const signed = new mesh.CardanoSDKSerializer().addSigningKeys(unsigned, [key]);
    return mesh.deserializeTx(signed).witnessSet().toCbor();
  }
  return { mesh, paymentHash, address, txHash, amount, utxo, witness };
}

test('Mesh builds a balanced metadata transaction and accepts only its exact Lace witness', { skip: !offline }, async () => {
  const { walletInputs, buildAnchorTransaction, attachLaceWitness } = api('./dist/modules/cardano-transaction.js');
  const wallet = await walletFixture();
  const [input] = walletInputs([wallet.utxo]);
  assert.equal(input.address, wallet.address);
  const root = 'b'.repeat(64);
  const draft = buildAnchorTransaction(input, root, 3, slot, protocol);
  const signed = await attachLaceWitness(draft.unsignedTx, wallet.witness(draft.unsignedTx), wallet.paymentHash);
  const tx = wallet.mesh.deserializeTx(signed.signedTx);
  assert.equal(tx.getId(), draft.hash);
  assert.equal(tx.body().ttl(), slot);
  assert.equal(tx.body().outputs()[0].address().toBech32(), wallet.address);
  assert.equal(tx.body().outputs()[0].amount().coin() + tx.body().fee(), 10_000_000n);
  assert.ok(tx.body().fee() >= 155381n + 44n * BigInt(signed.signedTx.length / 2));
  const metadata = tx.auxiliaryData().metadata().toCore();
  assert.deepEqual([...metadata.keys()], [1900n]);
  assert.deepEqual(Object.fromEntries(metadata.get(1900n)), { ...cardanoAnchorMetadata(root, 3)['1900'], v: 1n, count: 3n });
  await assert.rejects(attachLaceWitness(draft.unsignedTx, wallet.witness(draft.unsignedTx, '77'.repeat(32)), wallet.paymentHash), /different payment key/);
  const different = buildAnchorTransaction(input, 'c'.repeat(64), 3, slot, protocol);
  await assert.rejects(attachLaceWitness(draft.unsignedTx, wallet.witness(different.unsignedTx), wallet.paymentHash), /does not match/);
});

test('the automated Preprod signer signs only the expected batch and enforces the fee and expiry', { skip: !offline }, async () => {
  const mesh = api('@meshsdk/core-cst');
  const { loadSignerWallet, signAnchorDraft } = api('./dist/modules/cardano-signer-wallet.js');
  const { attachLaceWitness, buildAnchorTransaction, walletInputs } = api('./dist/modules/cardano-transaction.js');
  const { privateKey } = generateKeyPairSync('ed25519');
  const wallet = await loadSignerWallet(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  const cbor = mesh.toTxUnspentOutput({ input: { txHash: 'a'.repeat(64), outputIndex: 0 },
    output: { address: wallet.address, amount: [{ unit: 'lovelace', quantity: '10000000' }] } }).toCbor();
  const [input] = walletInputs([cbor]);
  const batch = { root: 'b'.repeat(64), recordCount: 1 };
  const draft = buildAnchorTransaction(input, batch.root, batch.recordCount, slot + 300, protocol);
  const sign = (change = {}, tip = slot, maxFee = 300_000n) => signAnchorDraft(wallet, [cbor], { ...batch, ...change }, draft, tip, protocol, maxFee);
  const signed = await attachLaceWitness(draft.unsignedTx, sign(), wallet.paymentHash);
  assert.equal(signed.transactionHash, draft.hash);
  assert.throws(() => sign({ root: 'c'.repeat(64) }), /expected self-return/);
  assert.throws(() => sign({ recordCount: 2 }), /expected self-return/);
  assert.throws(() => sign({}, slot + 300), /validity window/);
  assert.throws(() => sign({}, slot, 1n), /fee limit/);
});

test('Preprod lifecycle persists pending, submitted and confirmed states and retries the exact CBOR', { skip: !databaseUrl }, async () => {
  const url = new URL(databaseUrl);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname.startsWith('/cardano_'),
    'Use a disposable, migrated loopback PostgreSQL database named cardano_*');
  const { createPrismaClient } = api('@lhc/database');
  const db = createPrismaClient(databaseUrl);
  const { CardanoService } = api('./dist/modules/cardano.service.js');
  const { prepareAnchorBatch } = await import('../../backend/apps/worker/dist/anchor-engine.js');
  const wallet = await walletFixture();
  const tag = randomUUID();
  const operator = { sub: tag, roles: ['cardano_operator'] };
  const priorFetch = globalThis.fetch;
  const config = {
    CARDANO_NETWORK: 'preprod', CARDANO_PROVIDER: 'koios', CARDANO_OPERATOR_SUBJECTS: tag,
    KOIOS_PREPROD_API_TOKEN: '', CARDANO_METADATA_API_BASE_URL: 'https://preprod.koios.rest/api/v1',
  };
  const priorConfig = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
  Object.assign(process.env, config);
  try {
    const service = new CardanoService({ db });
    const hospital = await db.hospital.create({ data: { code: `cardano-${tag.slice(0, 8)}`, name: 'Synthetic Cardano hospital' } });
    const patient = await db.patient.create({ data: { displayName: 'Synthetic Cardano patient' } });
    const commitments = ['1', '2'].map(value => (tag.replaceAll('-', '') + value.repeat(32)));
    const records = [];
    for (const commitment of commitments) {
      const record = await db.medicalRecordIndex.create({ data: {
        hospitalId: hospital.id, patientId: patient.id, remoteRecordId: randomUUID(), recordVersion: 1,
        resourceType: 'Observation', integrityCommitment: commitment, nonceHex: 'a'.repeat(64),
      } });
      await db.outboxEvent.create({ data: { eventType: 'RECORD_REGISTERED', aggregateId: record.id, payload: {} } });
      records.push(record);
    }
    assert.equal(await prepareAnchorBatch(db), 2);
    const { root } = makeMerkleBatch(commitments);
    const metadata = cardanoAnchorMetadata(root, 2);
    const confirmations = [];
    let hash;
    let height = 100;
    let visible = false;
    let chainSlot = slot;
    globalThis.fetch = async (url, init) => {
      assert.ok(url.startsWith(config.CARDANO_METADATA_API_BASE_URL));
      assert.equal(init.headers.Authorization, undefined);
      const path = url.slice(config.CARDANO_METADATA_API_BASE_URL.length);
      if (path.startsWith('/tip?')) return Response.json([{ block_no: height, abs_slot: chainSlot }]);
      if (path === '/cli_protocol_params') return Response.json({ txFeePerByte: 44, txFeeFixed: 155381, utxoCostPerByte: 4310 });
      if (path === '/utxo_info') return Response.json([{ tx_hash: wallet.txHash, tx_index: 0, address: wallet.address,
        value: wallet.amount[0].quantity, is_spent: false, datum_hash: null, inline_datum: null, reference_script: null, asset_list: [] }]);
      if (path.startsWith('/tx_info?')) return Response.json(visible ? [{ tx_hash: hash, block_hash: 'b'.repeat(64), block_height: 100,
        metadata, plutus_contracts: [], collateral_inputs: [], collateral_output: null }] : []);
      if (path === '/submittx') {
        confirmations.push(Buffer.from(init.body).toString('hex'));
        return confirmations.length === 1 ? new Response(null, { status: 503 }) : new Response(hash, { status: 202 });
      }
      return assert.fail(`Unexpected provider path ${path}`);
    };
    const poll = async () => {
      await db.cardanoBatch.update({ where: { root }, data: { nextCheckAt: new Date(0) } });
      await service.poll();
      return db.cardanoBatch.findUniqueOrThrow({ where: { root } });
    };
    await assert.rejects(service.prepare({ sub: 'other-admin', roles: ['network_admin'] }, root, [wallet.utxo]), error => error.getStatus() === 403);
    await assert.rejects(service.list({ sub: 'other-signer', roles: ['cardano_operator'] }), error => error.getStatus() === 403);
    const listed = await service.list(operator);
    const pending = listed.items.find(item => item.root === root);
    assert.equal(pending.status, 'PENDING');
    assert.equal(Object.hasOwn(pending, 'signedTx'), false);
    const draft = await service.prepare(operator, root, [wallet.utxo]);
    assert.equal((await service.prepare(operator, root, [wallet.utxo])).unsignedTx, draft.unsignedTx);
    await assert.rejects(service.submit(operator, root, 'a0'), error => error.getStatus() === 400);
    const signature = wallet.witness(draft.unsignedTx);
    const receipt = await service.submit(operator, root, signature);
    hash = receipt.txHash;
    assert.equal(receipt.status, 'SUBMITTED');
    assert.equal(receipt.submittedAt, null);
    assert.equal((await service.submit(operator, root, signature)).txHash, hash);
    assert.equal(await db.administrativeAuditEvent.count({ where: { action: 'CARDANO_SUBMISSION_AUTHORIZED', targetId: root } }), 1);
    assert.equal((await poll()).errorCode, 'SUBMISSION_UNCERTAIN');
    assert.ok((await poll()).submittedAt);
    assert.equal(confirmations.length, 2);
    assert.equal(confirmations[0], confirmations[1]);
    assert.equal(wallet.mesh.deserializeTx(confirmations[0]).getId(), hash);
    visible = true;
    height = 101;
    assert.equal((await poll()).status, 'SUBMITTED');
    height = 102;
    assert.equal((await poll()).status, 'CONFIRMED');
    const anchor = await db.recordAnchor.findFirstOrThrow({ where: { batchId: root, recordIndexId: records[0].id } });
    assert.equal(anchor.status, 'CONFIRMED');
    assert.equal((await service.verifyRecord(records[0].id, records[0].integrityCommitment, anchor)).onchainVerified, true);
    assert.equal((await service.verifyRecord(records[0].id, records[1].integrityCommitment, anchor)).onchainVerified, false);
    visible = false;
    assert.equal((await service.verifyRecord(records[0].id, records[0].integrityCommitment, anchor)).onchainVerified, false);
    chainSlot += 800;
    assert.equal((await poll()).status, 'FAILED');
    assert.equal((await db.medicalRecordIndex.findUniqueOrThrow({ where: { id: records[0].id } })).anchorStatus, 'FAILED');
    assert.ok((await service.prepare(operator, root, [wallet.utxo])).unsignedTx !== draft.unsignedTx);
  } finally {
    globalThis.fetch = priorFetch;
    for (const [key, value] of Object.entries(priorConfig)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await db.$disconnect();
  }
});

test('provider independently verifies the live Preprod transaction', { skip: !liveHash }, async () => {
  const provider = preprodConfig().provider;
  assert.ok(provider, 'Configure the Preprod provider first');
  const chain = await readPreprodAnchor(preprodClient(provider), liveHash, process.env.LHC_CARDANO_LIVE_ROOT,
    Number(process.env.LHC_CARDANO_LIVE_COUNT));
  assert.equal(chain.status, 'CONFIRMED');
});
