import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import type { CircuitContext, CircuitResults, ConstructorContext, ConstructorResult, Curve25519Point,
  StateValue, ChargedState } from '@midnight-ntwrk/compact-runtime';
import { CompiledContract } from '@midnightntwrk/midnight-js-protocol/v9/compact-js';
import { Transaction, ZswapSecretKeys } from '@midnightntwrk/midnight-js-protocol/v9';
import { ContractState, sampleSigningKey } from '@midnight-ntwrk/compact-runtime';
import { createUnprovenDeployTx, submitCallTxAsync, submitTxAsync } from '@midnightntwrk/midnight-js-contracts';
import { indexerPublicDataProvider } from '@midnightntwrk/midnight-js-indexer-public-data-provider';
import { httpClientProofProvider } from '@midnightntwrk/midnight-js-http-client-proof-provider';
import { NodeZkConfigProvider } from '@midnightntwrk/midnight-js-node-zk-config-provider';
import { createLedger9MidnightProvider, createLedger9WalletProvider, SucceedEntirely } from '@midnightntwrk/midnight-js-types';
import { createKeystore, DustWallet, NoOpTransactionHistoryStorage, PublicKey,
  ShieldedWallet, UnshieldedWallet, WalletFacade, WalletSeeds } from '@midnightntwrk/wallet-sdk';
import { keyBytes } from '@lhc/shared/nic';
import { requiredConfig } from '@lhc/shared/runtime-config';

type Signature = { r: Curve25519Point; s: bigint };
type SettleArgs = [key: Uint8Array];
type CreateArgs = [key: Uint8Array, scope: Uint8Array, expiresAt: bigint];
type Call<Args extends unknown[]> = (context: CircuitContext<undefined>, ...args: Args) => Promise<CircuitResults<undefined, []>>;
type ConsentCircuits = {
  createRequest: Call<CreateArgs>; grantConsent: Call<SettleArgs>; revokeConsent: Call<SettleArgs>;
  verifyConsent: Call<[key: Uint8Array, scope: Uint8Array]>;
};
type Witnesses = {
  issuerSecret: () => [undefined, Uint8Array];
  patientKey: () => [undefined, Curve25519Point];
  patientSignature: () => [undefined, Signature];
};
type BindingContract = {
  witnesses: Witnesses;
  circuits: ConsentCircuits;
  impureCircuits: ConsentCircuits;
  provableCircuits: ConsentCircuits;
  initialState(context: ConstructorContext<undefined>, issuer: Uint8Array): Promise<ConstructorResult<undefined>>;
};
type LedgerRequest = { scope: Uint8Array; patientBinding: Uint8Array; status: bigint; expiresAt: bigint };
type ContractModule = {
  Contract: new (witnesses: Witnesses) => BindingContract;
  pureCircuits: { bindPatient(key: Uint8Array, publicKey: Curve25519Point): Uint8Array };
  ledger(state: StateValue | ChargedState): { requests: {
    member(key: Uint8Array): boolean; lookup(key: Uint8Array): LedgerRequest;
  } };
};

export type ChainScope = { address: string; key: string; scope: string; patientKey: string; expiry: number };
const ttlSeconds = 600;
export const midnightSubmissionRetryMs = (ttlSeconds + 120) * 1000;
const timestampStorageKey = '0xf0c365c3cf59d671eb72da0e7a4113c49f1f0515f462cdcf84e0f1d6045dfcbb';
const bytes = (hex: string) => Buffer.from(hex, 'hex');

function endpoint(name: string, protocols: string[]) {
  const url = new URL(requiredConfig(name));
  if (!protocols.includes(url.protocol) || url.username || url.password || url.hash)
    throw new Error(`${name} has unsupported URL components`);
  if (process.env.MIDNIGHT_NETWORK !== 'undeployed' && ['MIDNIGHT_RPC_HTTP', 'MIDNIGHT_RPC_WS',
    'MIDNIGHT_INDEXER_HTTP', 'MIDNIGHT_INDEXER_WS'].includes(name) && !['https:', 'wss:'].includes(url.protocol))
    throw new Error(`${name} requires TLS on public networks`);
  return url;
}

function decodePoint(hex: string) {
  const point = ed25519.Point.fromHex(hex);
  if (point.isSmallOrder() || !point.isTorsionFree()) throw new Error('Invalid Ed25519 point');
  return point.toAffine();
}

export async function midnightChain() {
  const networkId = requiredConfig('MIDNIGHT_NETWORK');
  if (!['undeployed', 'preview', 'preprod', 'mainnet'].includes(networkId)) throw new Error('Unsupported Midnight network');
  const rpc = endpoint('MIDNIGHT_RPC_HTTP', ['http:', 'https:']);
  const queryURL = endpoint('MIDNIGHT_INDEXER_HTTP', ['http:', 'https:']).href;
  const subscriptionURL = endpoint('MIDNIGHT_INDEXER_WS', ['ws:', 'wss:']).href;
  const publicDataProvider = indexerPublicDataProvider({ queryURL, subscriptionURL });
  const directory = resolve(process.env.MIDNIGHT_ARTIFACT_DIR ||
    fileURLToPath(new URL('../managed/medical-consent', import.meta.url)));
  const bindings = await import(pathToFileURL(resolve(directory, 'contract/index.js')).href) as ContractModule;
  const zkConfigProvider = new NodeZkConfigProvider<keyof ConsentCircuits>(directory);

  async function node(method: string, params: (string | number)[] = []) {
    const response = await fetch(rpc, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (!response.ok) throw new Error('Midnight RPC unavailable');
    const result = await response.json() as { error?: unknown; result?: unknown };
    if (result.error || result.result == null) throw new Error('Midnight RPC result unavailable');
    return result.result;
  }

  async function finalizedHead() {
    const head = await node('chain_getFinalizedHead');
    if (typeof head !== 'string' || !/^0x[a-f0-9]{64}$/i.test(head)) throw new Error('Invalid finalized head');
    const [timestamp, indexBlock] = await Promise.all([
      node('state_getStorage', [timestampStorageKey, head]),
      publicDataProvider.queryBlock({ type: 'blockHash', blockHash: head.slice(2) }),
    ]);
    if (typeof timestamp !== 'string' || !/^0x[a-f0-9]{16}$/i.test(timestamp) ||
        indexBlock?.hash.replace(/^0x/, '').toLowerCase() !== head.slice(2).toLowerCase())
      throw new Error('Midnight indexer has not caught up to the finalized head');
    const blockTime = Number(bytes(timestamp.slice(2)).readBigUInt64LE());
    if (!Number.isSafeInteger(blockTime) || Math.abs(Date.now() - blockTime) > 120_000)
      throw new Error('Midnight finalized head is stale');
    return { blockHash: head.slice(2), blockHeight: indexBlock.height, blockTime };
  }

  async function read(request: ChainScope) {
    const head = await finalizedHead();
    const snapshot = await publicDataProvider.queryContractState(request.address, { type: 'blockHash', blockHash: head.blockHash });
    if (!snapshot || snapshot.contractState.era !== 'v9') throw new Error('Midnight contract unavailable');
    const ledger = bindings.ledger(snapshot.contractState.deserialize({ v9: ContractState }).data);
    const key = bytes(request.key);
    if (!ledger.requests.member(key)) return { status: 0, active: false };
    const state = ledger.requests.lookup(key);
    const binding = bindings.pureCircuits.bindPatient(key, decodePoint(request.patientKey));
    if (!Buffer.from(state.scope).equals(bytes(request.scope)) ||
        !Buffer.from(state.patientBinding).equals(binding) || state.expiresAt !== BigInt(request.expiry))
      throw new Error('Midnight scope mismatch');
    return { status: Number(state.status), active: state.status === 2n && request.expiry * 1000 > Math.max(Date.now(), head.blockTime) };
  }

  async function confirmation(txId: string) {
    const tx = await publicDataProvider.watchForTxData(txId, { maxWaitMs: 4500 });
    const head = await finalizedHead();
    if (tx.era !== 'v9' || tx.blockHeight > head.blockHeight) throw new Error('Midnight transaction has not finalized');
    const hash = await node('chain_getBlockHash', [tx.blockHeight]);
    if (typeof hash !== 'string' || hash.replace(/^0x/, '').toLowerCase() !== tx.blockHash.replace(/^0x/, '').toLowerCase())
      throw new Error('Midnight transaction block is not canonical');
    return { ok: tx.status === SucceedEntirely, hash: tx.txHash, txId: tx.txId };
  }

  let walletPromise: ReturnType<typeof startWallet> | undefined;
  async function startWallet() {
    const seed = keyBytes(process.env.MIDNIGHT_WALLET_SEED, 'MIDNIGHT_WALLET_SEED');
    const seeds = WalletSeeds.fromMasterSeed(seed);
    seed.fill(0);
    const shieldedSecretKeys = ZswapSecretKeys.fromSeed(seeds.shielded);
    const keystore = createKeystore({ kind: 'schnorr', secret: seeds.unshielded }, networkId);
    const wallet = await WalletFacade.init({
      configuration: {
        networkId, indexerClientConnection: { indexerHttpUrl: queryURL, indexerWsUrl: subscriptionURL },
        provingServerUrl: endpoint('MIDNIGHT_PROOF_URL', ['http:', 'https:']),
        relayURL: endpoint('MIDNIGHT_RPC_WS', ['ws:', 'wss:']), txHistoryStorage: new NoOpTransactionHistoryStorage(),
        costParameters: { additionalFeeOverhead: 300_000_000_000_000n, feeBlocksMargin: 5 },
      },
      shielded: config => ShieldedWallet(config).startWithSeed(seeds.shielded),
      unshielded: config => UnshieldedWallet(config).startWithPublicKey(PublicKey.fromKeyStore(keystore)),
      dust: config => DustWallet(config).startWithSeed(seeds.dust),
    });
    await wallet.start(seeds);
    return { wallet, shieldedSecretKeys, keystore };
  }

  function walletContext() {
    walletPromise ??= startWallet().catch(error => { walletPromise = undefined; throw error; });
    return walletPromise;
  }

  async function providers(recordId?: (id: string) => Promise<void>) {
    const { wallet, shieldedSecretKeys } = await walletContext();
    return {
      config: { networkId, ttlSeconds }, publicDataProvider, zkConfigProvider,
      proofProvider: httpClientProofProvider({ url: endpoint('MIDNIGHT_PROOF_URL', ['http:', 'https:']).href, zkConfigProvider }),
      walletProvider: createLedger9WalletProvider({
        getCoinPublicKey: () => shieldedSecretKeys.coinPublicKey,
        getEncryptionPublicKey: () => shieldedSecretKeys.encryptionPublicKey,
        balanceTx: async (tx, ttl) => {
          const handle = wallet.adoptTransaction(tx.serialize(), 'Unbound');
          const recipe = await wallet.balanceUnboundTransaction(handle, { ttl: ttl ?? new Date(Date.now() + ttlSeconds * 1000) });
          const finalized = await wallet.finalizeRecipe(recipe);
          return finalized.serialize();
        },
      }),
      midnightProvider: createLedger9MidnightProvider(async tx => {
        const finalized = tx.deserialize({ v9: Transaction });
        const id = finalized.identifiers()[0];
        if (!id || !/^[a-f0-9]{64}(?:[a-f0-9]{2})?$/.test(id)) throw new Error('Invalid submitted transaction identifier');
        await recordId?.(id);
        return wallet.submitTransaction(wallet.adoptTransaction(tx.serialize(), 'Finalized'));
      }),
    };
  }

  function compiled(witnesses: Witnesses) {
    return CompiledContract.make('medical-consent', bindings.Contract).pipe(
      CompiledContract.withWitnesses(witnesses), CompiledContract.withCompiledFileAssets(directory),
    );
  }

  function issuer() { return keyBytes(process.env.MIDNIGHT_ISSUER_SECRET, 'MIDNIGHT_ISSUER_SECRET'); }
  function missing(): never { throw new Error('Circuit requested an unavailable witness'); }

  async function submit(request: ChainScope, op: 'createRequest' | 'grantConsent' | 'revokeConsent',
    signature: string, recordId: (id: string) => Promise<void>) {
    const contract = compiled({
      issuerSecret: () => [undefined, issuer()], patientKey: () => [undefined, decodePoint(request.patientKey)],
      patientSignature: () => [undefined, {
        r: decodePoint(signature.slice(0, 64)), s: BigInt('0x' + bytes(signature.slice(64)).reverse().toString('hex')),
      }],
    });
    const options = { compiledContract: contract, contractAddress: request.address };
    const connected = await providers(recordId);
    if (op === 'createRequest')
      return (await submitCallTxAsync(connected, { ...options, circuitId: op,
        args: [bytes(request.key), bytes(request.scope), BigInt(request.expiry)] })).txId;
    return (await submitCallTxAsync(connected, { ...options, circuitId: op, args: [bytes(request.key)] })).txId;
  }

  async function deploy() {
    const connected = await providers();
    const contract = compiled({ issuerSecret: missing, patientKey: missing, patientSignature: missing });
    // Use a one-time maintenance authority and discard it after deployment.
    const unsigned = await createUnprovenDeployTx(connected, { compiledContract: contract,
      signingKey: sampleSigningKey(), args: [createHash('sha256').update(issuer()).digest()] });
    const txId = await submitTxAsync(connected, { unprovenTx: unsigned.private.unprovenTx });
    return { address: unsigned.public.contractAddress, txId };
  }

  async function registerDust() {
    const { wallet, keystore } = await walletContext();
    const state = await wallet.waitForSyncedState();
    const coins = state.unshielded.availableCoins.filter(coin => coin.meta?.registeredForDustGeneration !== true);
    if (!coins.length) return null;
    const { fee } = await wallet.estimateRegistration(coins);
    await wallet.waitForGeneratedDust(coins, fee);
    const recipe = await wallet.registerNightUtxosForDustGeneration(coins, keystore.getPublicKey(), async data => keystore.signData(data));
    return wallet.submitTransaction(await wallet.finalizeRecipe(recipe));
  }

  return { read, submit, confirmation, deploy, registerDust,
    address: async () => (await walletContext()).keystore.getBech32Address().asString(),
    close: async () => { await publicDataProvider.dispose(); if (walletPromise) await (await walletPromise).wallet.stop(); },
  };
}
