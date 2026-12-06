import { generateKeyPairSync } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { toTxUnspentOutput } from '@meshsdk/core-cst';
import { CARDANO_HASH, preprodClient, preprodConfig } from '@lhc/shared/cardano-verification';
import { configuredHttpBase, requiredConfig } from '@lhc/shared/runtime-config';
import { loadSignerWallet, signAnchorDraft } from './modules/cardano-signer-wallet';

type Batch = { root: string; recordCount: number; status: string; errorCode?: string | null };
type BatchPage = { items: Batch[]; nextCursor: string | null; canSubmit: boolean; providerConfigured: boolean };
type KoiosOutput = { tx_hash: string; tx_index: number; address: string; value: string; asset_list: unknown[];
  datum_hash: unknown; inline_datum: unknown; reference_script: unknown; is_spent?: boolean };

function signerUrl(name: string) {
  const url = configuredHttpBase(requiredConfig(name), name, false, true);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new Error(`${name} requires HTTPS outside loopback`);
  return url.href.replace(/\/+$/, '');
}

async function readSecret(name: string) {
  const file = requiredConfig(name);
  if (!isAbsolute(file)) throw new Error(`${name} requires an absolute secret-file path`);
  const info = await stat(file);
  if (!info.isFile() || info.size > 8192 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw new Error(`${name} must be a restricted private file`);
  return (await readFile(file, 'utf8')).trim();
}

async function run() {
  const providerConfig = preprodConfig().provider;
  if (providerConfig?.kind !== 'koios') throw new Error('The automated signer requires Koios Preprod');
  const { baseUrl: koiosUrl, token: koiosToken } = providerConfig;
  const wallet = await loadSignerWallet(await readSecret('CARDANO_SIGNER_KEY_FILE'));
  const clientSecret = await readSecret('CARDANO_SIGNER_CLIENT_SECRET_FILE');
  const clientId = requiredConfig('CARDANO_SIGNER_CLIENT_ID');
  const tokenUrl = `${signerUrl('OIDC_ISSUER')}/protocol/openid-connect/token`;
  const batchesUrl = `${signerUrl('CARDANO_SIGNER_API_URL')}/admin/cardano/batches`;
  const pollMs = Number(process.env.CARDANO_SIGNER_POLL_MS ?? 30_000);
  const maxFee = BigInt(process.env.CARDANO_SIGNER_MAX_FEE_LOVELACE ?? '300000');
  if (!Number.isSafeInteger(pollMs) || pollMs < 15_000 || pollMs > 600_000 || maxFee < 1n || maxFee > 1_000_000n)
    throw new Error('Invalid signing interval or fee limit');

  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
  let cursor: string | null = null;
  let lastStatus = '';
  let token = '';
  let expires = 0;
  const retryAfter = new Map<string, number>();
  function report(status: string) {
    if (status !== lastStatus) console.log(`Cardano signer: ${status}`);
    lastStatus = status;
  }
  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([stop.signal, AbortSignal.timeout(8000)]) });
    if (!response.ok) throw new Error(`Request returned HTTP ${response.status}`);
    return response.json() as Promise<T>;
  }
  async function api<T>(path: string, body?: object) {
    if (Date.now() >= expires) {
      const result = await request<{ access_token: string; expires_in: number }>(tokenUrl, {
        method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      });
      if (!result.access_token || !Number.isFinite(result.expires_in)) throw new Error('Invalid signer access token response');
      token = result.access_token;
      expires = Date.now() + Math.max(0, result.expires_in - 15) * 1000;
    }
    return request<T>(batchesUrl + path, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  }

  const chain = preprodClient(providerConfig);
  async function cycle() {
    const page: BatchPage = await api<BatchPage>(`?limit=25${cursor ? `&cursor=${cursor}` : ''}`);
    if (!page.canSubmit || !page.providerConfigured) throw new Error('Signer role, allowlist or API provider missing');
    const now = Date.now();
    for (const [root, until] of retryAfter) if (until <= now) retryAfter.delete(root);
    const batch = page.items.find(row => !retryAfter.has(row.root) &&
      (row.status === 'PENDING' || row.status === 'FAILED' && row.errorCode === 'TRANSACTION_EXPIRED'));
    if (!batch) { cursor = page.nextCursor; report('waiting for a batch'); return; }
    if (!CARDANO_HASH.test(batch.root)) throw new Error('Invalid batch root');
    const rows = await request<KoiosOutput[]>(`${koiosUrl}/address_utxos?limit=40`, {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(koiosToken ? { Authorization: `Bearer ${koiosToken}` } : {}) },
      body: JSON.stringify({ _addresses: [wallet.address], _extended: true }),
    });
    const utxos = rows.filter(row => row.address === wallet.address && CARDANO_HASH.test(row.tx_hash) &&
      Number.isSafeInteger(row.tx_index) && row.tx_index >= 0 && row.tx_index <= 65535 && row.is_spent !== true &&
      row.datum_hash === null && row.inline_datum === null && row.reference_script === null &&
      Array.isArray(row.asset_list) && row.asset_list.length === 0 && /^\d{1,18}$/.test(row.value) && BigInt(row.value) >= 2_000_000n)
      .map(row => toTxUnspentOutput({ input: { txHash: row.tx_hash, outputIndex: row.tx_index },
        output: { address: wallet.address, amount: [{ unit: 'lovelace', quantity: row.value }] } }).toCbor());
    if (!utxos.length) { report(`waiting for an ADA-only Preprod output of at least 2 tADA at ${wallet.address}`); return; }
    // Advance on a reservation conflict so an older manually reserved batch cannot block the entire queue.
    let draft: { unsignedTx: string; expiresSlot: number };
    try { draft = await api(`/${batch.root}/prepare`, { utxos }); }
    catch (error) {
      if (error instanceof Error && error.message === 'Request returned HTTP 409') {
        retryAfter.set(batch.root, Date.now() + 120_000);
        report('funding output or batch is reserved');
        return;
      }
      throw error;
    }
    const [tip, fees] = await Promise.all([chain.tip(), chain.feeParameters()]);
    const witness = signAnchorDraft(wallet, utxos, batch, draft, tip.slot, fees, maxFee);
    await api(`/${batch.root}/submit`, { witness });
    cursor = null;
    report(`queued batch ${batch.root}`);
  }

  console.log(`Cardano signer Preprod address ${wallet.address}`);
  const once = process.argv[2] === '--once';
  let failures = 0;
  while (!stop.signal.aborted) {
    try { await cycle(); failures = 0; }
    catch {
      if (stop.signal.aborted) break;
      failures++;
      report('cycle failed, check provider configuration and batch status');
      if (once) process.exitCode = 1;
    }
    if (once) break;
    await delay(Math.min(pollMs * 2 ** Math.min(failures, 4), 600_000), undefined, { signal: stop.signal }).catch(() => undefined);
  }
}

async function main() {
  if (process.argv[2] !== '--init-wallet') return run();
  const file = requiredConfig('CARDANO_SIGNER_KEY_FILE');
  if (!isAbsolute(file)) throw new Error('The payment key path must be absolute');
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  await writeFile(file, pem, { flag: 'wx', mode: 0o600 });
  console.log(`Preprod funding address ${(await loadSignerWallet(pem)).address}`);
}

main().catch(error => {
  if (error instanceof Error && /^(CARDANO_|OIDC_|Invalid signing|The automated signer|The payment key path)/.test(error.message)) console.error(error.message);
  else console.error('Unable to start the Cardano signer. Check the private key and signer configuration.');
  process.exitCode = 1;
});
