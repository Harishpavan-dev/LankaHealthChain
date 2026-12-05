import { validatePublicCardanoMetadata, verifyMerkleProofWithCount, type InclusionProof } from './merkle.ts';
import { configuredHttpBase, type RuntimeEnvironment } from './runtime-config.ts';

export const CARDANO_HASH = /^[a-f0-9]{64}$/;
export const MIN_CONFIRMATIONS = 3;

type ProviderConfig =
  | { kind: 'blockfrost'; baseUrl: string; projectId: string }
  | { kind: 'koios'; baseUrl: string; token?: string };

export function preprodConfig(env: RuntimeEnvironment = process.env) {
  if (env.CARDANO_NETWORK && env.CARDANO_NETWORK !== 'preprod') throw new Error('CARDANO_NETWORK must be preprod');
  const kind = env.CARDANO_PROVIDER?.trim() || 'blockfrost';
  if (kind !== 'blockfrost' && kind !== 'koios') throw new Error('CARDANO_PROVIDER must be koios or blockfrost');
  const operators = new Set((env.CARDANO_OPERATOR_SUBJECTS ?? '').split(',').map(item => item.trim()).filter(Boolean));
  if (operators.size > 100 || [...operators].some(subject => !/^[a-zA-Z0-9_:@.-]{1,128}$/.test(subject)))
    throw new Error('CARDANO_OPERATOR_SUBJECTS contains an invalid Keycloak subject');
  const host = kind === 'koios' ? 'preprod.koios.rest' : 'cardano-preprod.blockfrost.io';
  const apiPath = kind === 'koios' ? '/api/v1' : '/api/v0';
  const configured = env.CARDANO_METADATA_API_BASE_URL?.trim() || `https://${host}${apiPath}`;
  const url = configuredHttpBase(configured, 'CARDANO_METADATA_API_BASE_URL', true, true);
  if (url.host !== host || url.pathname.replace(/\/$/, '') !== apiPath)
    throw new Error(`CARDANO_METADATA_API_BASE_URL must point to the ${kind} Preprod API`);
  const baseUrl = `${url.origin}${apiPath}`;

  if (kind === 'koios') {
    const token = env.KOIOS_PREPROD_API_TOKEN?.trim() || undefined;
    if (token && !/^[a-zA-Z0-9._~+/-]{15,2000}={0,2}$/.test(token)) throw new Error('Invalid KOIOS_PREPROD_API_TOKEN');
    const provider: ProviderConfig = { kind, baseUrl, token };
    return { operators, provider };
  }

  const projectId = env.BLOCKFROST_PREPROD_PROJECT_ID?.trim();
  if ((projectId && !/^preprod[a-zA-Z0-9]{8,190}$/.test(projectId)) || (operators.size && !projectId))
    throw new Error('Cardano requires a Preprod Blockfrost project ID');
  const provider: ProviderConfig | null = projectId ? { kind, projectId, baseUrl } : null;
  return { operators, provider };
}

export class PreprodProviderError extends Error {
  readonly status: number;
  constructor(status: number) {
    super('Cardano Preprod provider request failed');
    this.status = status;
  }
}

export type CardanoTip = { height: number; slot: number };
type FeeParameters = { minFeeA: number; minFeeB: number; coinsPerUtxoSize: number };
type FundingInput = { txHash: string; outputIndex: number; address: string; lovelace: string };
type IndexedTransaction = { hash: string; block: string; height: number; valid: boolean; metadata(): Promise<unknown> };
export interface PreprodClient {
  tip(): Promise<CardanoTip>;
  feeParameters(): Promise<FeeParameters>;
  hasFundingInput(input: FundingInput): Promise<boolean>;
  transaction(hash: string): Promise<IndexedTransaction | null>;
  submit(cbor: string, hash: string): Promise<void>;
}

export function preprodClient(config: ProviderConfig, fetchImpl: typeof fetch = fetch): PreprodClient {
  const authHeaders: Record<string, string> = config.kind === 'blockfrost' ? { project_id: config.projectId }
    : config.token ? { Authorization: `Bearer ${config.token}` } : {};

  async function request(path: string, body?: string | Buffer<ArrayBuffer>, contentType?: string): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(`${config.baseUrl}${path}`, {
        headers: { ...authHeaders, ...(contentType ? { 'Content-Type': contentType } : {}) },
        ...(body !== undefined ? { method: 'POST', body } : {}),
        redirect: 'error', signal: AbortSignal.timeout(8000),
      });
    } catch { throw new PreprodProviderError(0); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new PreprodProviderError(response.status);
    }
    return response;
  }

  async function json<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const response = await request(path, body && JSON.stringify(body), body && 'application/json');
    try { return await response.json() as T; } catch { throw new PreprodProviderError(0); }
  }

  async function blockfrostLookup<T>(path: string): Promise<T | null> {
    try { return await json<T>(path); }
    catch (error) { if (error instanceof PreprodProviderError && error.status === 404) return null; throw error; }
  }

  async function submit(cbor: string, hash: string) {
    const response = await request(config.kind === 'koios' ? '/submittx' : '/tx/submit', Buffer.from(cbor, 'hex'), 'application/cbor');
    let receipt: unknown;
    try {
      const text = (await response.text()).trim();
      receipt = text.startsWith('"') ? JSON.parse(text) : text;
    } catch { throw new PreprodProviderError(0); }
    if (receipt !== hash) throw new PreprodProviderError(0);
  }

  if (config.kind === 'koios') {
    return {
      async tip() {
        const [tip] = await json<Array<{ block_no: number; abs_slot: number }>>('/tip?select=block_no,abs_slot');
        return checkedTip(tip?.block_no, tip?.abs_slot);
      },
      async feeParameters() {
        const params = await json<{ txFeePerByte: number; txFeeFixed: number; utxoCostPerByte: number }>('/cli_protocol_params');
        return checkedFees(params?.txFeePerByte, params?.txFeeFixed, params?.utxoCostPerByte);
      },
      async hasFundingInput(input) {
        const utxos = await json<Array<{ tx_hash: string; tx_index: number; address: string; value: string; is_spent: boolean;
          datum_hash: unknown; inline_datum: unknown; reference_script: unknown; asset_list: unknown[] }>>('/utxo_info', {
          _utxo_refs: [`${input.txHash}#${input.outputIndex}`], _extended: true,
        });
        const output = utxos.find(row => row.tx_hash === input.txHash && row.tx_index === input.outputIndex);
        return Boolean(output && output.is_spent === false && output.address === input.address && output.value === input.lovelace &&
          output.datum_hash === null && output.inline_datum === null && output.reference_script === null &&
          Array.isArray(output.asset_list) && output.asset_list.length === 0);
      },
      async transaction(hash) {
        const [tx] = await json<Array<{ tx_hash: string; block_hash: string; block_height: number;
          metadata: Record<string, unknown> | null; plutus_contracts: unknown[]; collateral_inputs: unknown[]; collateral_output: unknown }>>(
          '/tx_info?select=tx_hash,block_hash,block_height,metadata,plutus_contracts,collateral_inputs,collateral_output',
          { _tx_hashes: [hash], _metadata: true, _scripts: true },
        );
        if (!tx) return null;
        // The anchor is a key-witness metadata transaction. A phase-2 script
        // transaction that only consumed collateral cannot serve as an anchor.
        const valid = Array.isArray(tx.plutus_contracts) && tx.plutus_contracts.length === 0 &&
          Array.isArray(tx.collateral_inputs) && tx.collateral_inputs.length === 0 && tx.collateral_output === null;
        return { hash: tx.tx_hash, block: tx.block_hash, height: tx.block_height, valid,
          metadata: async () => tx.metadata && Object.entries(tx.metadata).map(([label, json_metadata]) => ({ label, json_metadata })) };
      },
      submit,
    };
  }

  return {
    async tip() {
      const tip = await json<{ height: number; slot: number }>('/blocks/latest');
      return checkedTip(tip?.height, tip?.slot);
    },
    async feeParameters() {
      const params = await json<{ min_fee_a: number; min_fee_b: number; coins_per_utxo_size: string }>('/epochs/latest/parameters');
      return checkedFees(params?.min_fee_a, params?.min_fee_b, Number(params?.coins_per_utxo_size));
    },
    async hasFundingInput(input) {
      const tx = await blockfrostLookup<{ hash: string; outputs: Array<{ output_index: number; address: string;
        amount: Array<{ unit: string; quantity: string }>; consumed_by_tx: string | null; collateral: boolean;
        data_hash: unknown; inline_datum: unknown; reference_script_hash: unknown }> }>(`/txs/${input.txHash}/utxos`);
      const output = tx?.outputs?.find(row => row.output_index === input.outputIndex);
      return Boolean(tx?.hash === input.txHash && output && output.consumed_by_tx === null && output.address === input.address &&
        !output.collateral && !output.data_hash && !output.inline_datum && !output.reference_script_hash &&
        output.amount.length === 1 && output.amount[0].unit === 'lovelace' && output.amount[0].quantity === input.lovelace);
    },
    async transaction(hash) {
      const tx = await blockfrostLookup<{ hash: string; block: string; block_height: number; valid_contract: boolean }>(`/txs/${hash}`);
      return tx && { hash: tx.hash, block: tx.block, height: tx.block_height, valid: tx.valid_contract === true,
        metadata: () => json(`/txs/${hash}/metadata`) };
    },
    submit,
  };
}

function checkedTip(height: number, slot: number): CardanoTip {
  if (!Number.isSafeInteger(height) || height < 0 || !Number.isSafeInteger(slot) || slot < 0) throw new PreprodProviderError(0);
  return { height, slot };
}

function checkedFees(minFeeA: number, minFeeB: number, coinsPerUtxoSize: number): FeeParameters {
  if (![minFeeA, minFeeB, coinsPerUtxoSize].every(value => Number.isSafeInteger(value) && value > 0)) throw new PreprodProviderError(0);
  return { minFeeA, minFeeB, coinsPerUtxoSize };
}

type AnchorMetadata = { v: number; alg: string; root: string; count: number };
function metadataBody(metadata: unknown): AnchorMetadata | null {
  if (!Array.isArray(metadata) || metadata.length !== 1 || metadata[0]?.label !== '1900') return null;
  const body = metadata[0].json_metadata;
  return validatePublicCardanoMetadata({ '1900': body }) ? body as AnchorMetadata : null;
}

export function verifyAnchorProof(metadata: unknown, proof: InclusionProof, expectedCount?: number, expectedCommitment?: string) {
  const body = metadataBody(metadata);
  return Boolean(body && proof && typeof proof.commitment === 'string' &&
    (expectedCount === undefined || body.count === expectedCount) &&
    (expectedCommitment === undefined || proof.commitment === expectedCommitment) &&
    verifyMerkleProofWithCount(proof, body.root, body.count));
}
export { verifyAnchorProof as verifyBlockfrostAnchor };

export async function readPreprodAnchor(client: PreprodClient, txHash: string, root: string, count: number) {
  if (!CARDANO_HASH.test(txHash) || !CARDANO_HASH.test(root)) throw new Error('Invalid Cardano transaction hash or root');
  const tx = await client.transaction(txHash);
  if (!tx) return { status: 'MISSING' } as const;
  if (tx.hash !== txHash || !CARDANO_HASH.test(tx.block) || !Number.isSafeInteger(tx.height) || tx.height < 0)
    throw new PreprodProviderError(0);
  const tip = await client.tip();
  if (tip.height - tx.height + 1 < MIN_CONFIRMATIONS) return { status: 'SHALLOW' } as const;
  const metadata = await tx.metadata();
  const body = metadataBody(metadata);
  if (!tx.valid || body?.root !== root || body.count !== count) return { status: 'MISMATCH' } as const;
  return { status: 'CONFIRMED', block: tx.block, metadata } as const;
}
