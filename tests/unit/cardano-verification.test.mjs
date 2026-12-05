import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeMerkleBatch} from '../../backend/packages/shared/src/merkle.ts';
import {preprodClient,preprodConfig,PreprodProviderError,readPreprodAnchor,verifyBlockfrostAnchor} from '../../backend/packages/shared/src/cardano-verification.ts';
const hash=x=>createHash('sha256').update(x).digest('hex');
const batch=makeMerkleBatch([hash('one'),hash('two'),hash('three')]);
const blockfrost=[{label:'1900',json_metadata:{v:1,alg:'LHC_SHA256_MERKLE_V1',root:batch.root,count:3}}];
const baseUrl='https://cardano-preprod.blockfrost.io/api/v0';
const txHash=hash('transaction');
const block=hash('block');
const config={CARDANO_NETWORK:'preprod',CARDANO_PROVIDER:'blockfrost',CARDANO_METADATA_API_BASE_URL:baseUrl,
  BLOCKFROST_PREPROD_PROJECT_ID:'preprodtestkey123456789'};
test('verifies matching Blockfrost metadata and Merkle inclusion proof',()=>assert.equal(verifyBlockfrostAnchor(blockfrost,batch.proofs[0],3),true));
test('rejects forged or altered Cardano metadata',()=>{
 assert.equal(verifyBlockfrostAnchor([],batch.proofs[0]),false);
 assert.equal(verifyBlockfrostAnchor([{label:'1900',json_metadata:{...blockfrost[0].json_metadata,root:`0x${hash('fake')}`}}],batch.proofs[0]),false);
 assert.equal(verifyBlockfrostAnchor(blockfrost,batch.proofs[0],5),false);
 assert.equal(verifyBlockfrostAnchor([...blockfrost,{label:'123',json_metadata:{extra:true}}],batch.proofs[0]),false);
});
test('Preprod checks inclusion and depth before matching the exact on-chain root and count', async () => {
 const calls=[];
 let height=101;
 const provider=preprodClient(preprodConfig(config).provider,async(url,init)=>{
  calls.push(url);
  assert.equal(init.redirect,'error');
  assert.equal(init.headers.project_id,config.BLOCKFROST_PREPROD_PROJECT_ID);
  if(url===`${baseUrl}/txs/${txHash}`) return Response.json({hash:txHash,block,block_height:100,valid_contract:true});
  if(url===`${baseUrl}/blocks/latest`) return Response.json({height,slot:500});
  if(url===`${baseUrl}/txs/${txHash}/metadata`) return Response.json(blockfrost);
  throw Error('Unexpected request');
 });
 assert.deepEqual(await readPreprodAnchor(provider,txHash,batch.root,3),{status:'SHALLOW'});
 assert.equal(calls.length,2);
 height++;
 assert.deepEqual(await readPreprodAnchor(provider,txHash,batch.root,3),{status:'CONFIRMED',block,metadata:blockfrost});
 assert.deepEqual(await readPreprodAnchor(provider,txHash,batch.root,7),{status:'MISMATCH'});
 assert.deepEqual(await readPreprodAnchor(provider,txHash,hash('different root'),3),{status:'MISMATCH'});
});
test('config rejects mainnet, Preview, non-Preprod keys and an unconfigured operator',async()=>{
 for(const changes of [{CARDANO_NETWORK:'mainnet'},{CARDANO_METADATA_API_BASE_URL:baseUrl.replace('preprod','preview')},
   {BLOCKFROST_PREPROD_PROJECT_ID:'mainnettestkey123456789'},{BLOCKFROST_PREPROD_PROJECT_ID:'',CARDANO_OPERATOR_SUBJECTS:'operator'}])
   assert.throws(()=>preprodConfig({...config,...changes}));
 const provider=preprodClient(preprodConfig(config).provider,()=>assert.fail('Unexpected network request'));
 await assert.rejects(readPreprodAnchor(provider,'../bad',batch.root,3),/Invalid Cardano/);
});

test('an absent transaction and an unavailable provider are distinguished',async()=>{
 for(const code of [404,429,503]){
  const provider=preprodClient(preprodConfig(config).provider,async()=>new Response(null,{status:code}));
  const request=readPreprodAnchor(provider,txHash,batch.root,3);
  if(code===404) assert.deepEqual(await request,{status:'MISSING'});
  else await assert.rejects(request,error=>error instanceof PreprodProviderError && error.status===code);
 }
});

test('signed CBOR is posted as bytes and the provider must return the exact transaction hash',async()=>{
 let receipt=txHash;
 const provider=preprodClient(preprodConfig(config).provider,async(url,init)=>{
  assert.equal(url,`${baseUrl}/tx/submit`);
  assert.equal(init.method,'POST');
  assert.equal(init.headers['Content-Type'],'application/cbor');
  assert.deepEqual(init.body,Buffer.from('aabb','hex'));
  return Response.json(receipt);
 });
 await provider.submit('aabb',txHash);
 receipt=hash('different transaction');
 await assert.rejects(provider.submit('aabb',txHash),PreprodProviderError);
});

test('Koios Preprod validates the exact funding output and normalizes protocol parameters', async () => {
 const config = preprodConfig({ CARDANO_PROVIDER: 'koios' });
 const input = { txHash, outputIndex: 0, address: 'addr_test1synthetic', lovelace: '3000000' };
 let spent = false;
 const provider = preprodClient(config.provider, async (url, init) => {
  assert.ok(url.startsWith('https://preprod.koios.rest/api/v1/'));
  assert.equal(init.headers.project_id, undefined);
  assert.equal(init.headers.Authorization, undefined);
  if (url.endsWith('/cli_protocol_params')) return Response.json({ txFeePerByte: 44, txFeeFixed: 155381, utxoCostPerByte: 4310 });
  assert.ok(url.endsWith('/utxo_info'));
  assert.deepEqual(JSON.parse(init.body), { _utxo_refs: [`${txHash}#0`], _extended: true });
  return Response.json([{ tx_hash: txHash, tx_index: 0, address: input.address, value: input.lovelace,
   is_spent: spent, datum_hash: null, inline_datum: null, reference_script: null, asset_list: [] }]);
 });
 assert.deepEqual(await provider.feeParameters(), { minFeeA: 44, minFeeB: 155381, coinsPerUtxoSize: 4310 });
 assert.equal(await provider.hasFundingInput(input), true);
 spent = true;
 assert.equal(await provider.hasFundingInput(input), false);
 assert.throws(() => preprodConfig({ CARDANO_PROVIDER: 'koios', CARDANO_METADATA_API_BASE_URL: 'https://preview.koios.rest/api/v1' }));
});

test('Koios confirms a metadata anchor only after depth and rejects a collateral transaction', async () => {
 const { provider: config } = preprodConfig({ CARDANO_PROVIDER: 'koios', KOIOS_PREPROD_API_TOKEN: 'synthetic-token-abc' });
 const tx = { tx_hash: txHash, block_hash: block, block_height: 100,
   metadata: { 1900: blockfrost[0].json_metadata }, plutus_contracts: [], collateral_inputs: [], collateral_output: null };
 let height = 101;
 let visible = false;
 const provider = preprodClient(config, async (url, init) => {
  assert.equal(init.headers.Authorization, 'Bearer synthetic-token-abc');
  assert.equal(init.redirect, 'error');
  if (url.includes('/tip?')) return Response.json([{ block_no: height, abs_slot: 500 }]);
  assert.ok(url.includes('/tx_info?'));
  assert.deepEqual(JSON.parse(init.body), { _tx_hashes: [txHash], _metadata: true, _scripts: true });
  return Response.json(visible ? [tx] : []);
 });
 assert.deepEqual(await readPreprodAnchor(provider, txHash, batch.root, 3), { status: 'MISSING' });
 visible = true;
 assert.deepEqual(await readPreprodAnchor(provider, txHash, batch.root, 3), { status: 'SHALLOW' });
 height++;
 assert.deepEqual(await readPreprodAnchor(provider, txHash, batch.root, 3), { status: 'CONFIRMED', block, metadata: blockfrost });
 tx.collateral_inputs = [{ index: 0 }];
 assert.deepEqual(await readPreprodAnchor(provider, txHash, batch.root, 3), { status: 'MISMATCH' });
});

test('Koios posts CBOR to submittx and requires the matching receipt', async () => {
 const { provider: config } = preprodConfig({ CARDANO_PROVIDER: 'koios' });
 let receipt = txHash;
 const provider = preprodClient(config, async (url, init) => {
  assert.equal(url, 'https://preprod.koios.rest/api/v1/submittx');
  assert.equal(init.headers['Content-Type'], 'application/cbor');
  assert.deepEqual(init.body, Buffer.from('ab12', 'hex'));
  return new Response(receipt, { status: 202 });
 });
 await provider.submit('ab12', txHash);
 receipt = hash('wrong koios receipt');
 await assert.rejects(provider.submit('ab12', txHash), PreprodProviderError);
});

test('valid proof for a different record cannot verify this patient record',()=>{
 assert.equal(verifyBlockfrostAnchor(blockfrost,batch.proofs[1],3,batch.proofs[0].commitment),false);
});
test('out-of-range proof index is rejected even with authentic metadata root',()=>{
 assert.equal(verifyBlockfrostAnchor(blockfrost,{...batch.proofs[0],index:7},3),false);
});
