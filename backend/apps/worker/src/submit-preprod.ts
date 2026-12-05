import { readFile } from 'node:fs/promises';
import { BlockfrostProvider } from '@meshsdk/provider';
import { preprodClient, preprodConfig } from '@lhc/shared/cardano-verification';

async function submit() {
  if (process.env.LHC_SUBMIT_PREPROD !== 'YES_I_APPROVE_TESTNET')
    throw new Error('Explicit operator authorization is required');
  const [file, expectedHash] = process.argv.slice(2);
  if (!file || !/^[a-f0-9]{64}$/.test(expectedHash ?? '')) throw new Error('Signed envelope and its Cardano CLI hash are required');
  let envelope: { type?: unknown; cborHex?: unknown };
  try {
    const raw = await readFile(file, 'utf8');
    if (raw.length > 70_000) throw new Error('Oversized signed envelope');
    envelope = JSON.parse(raw);
  } catch {
    throw new Error('Unable to read the signed Cardano transaction envelope');
  }
  if (!envelope || typeof envelope !== 'object') throw new Error('Invalid signed Cardano transaction envelope');
  if (typeof envelope.type !== 'string' || !/^Tx (ConwayEra|BabbageEra)$/.test(envelope.type) ||
      typeof envelope.cborHex !== 'string' || !/^(?:[0-9a-f]{2}){1,32768}$/i.test(envelope.cborHex))
    throw new Error('Invalid signed Cardano transaction envelope');

  if (process.env.LHC_CARDANO_SUBMISSION_PROVIDER === 'koios') {
    const provider = preprodConfig({ ...process.env, CARDANO_PROVIDER: 'koios' }).provider;
    if (!provider) throw new Error('Configure the Koios Preprod provider');
    await preprodClient(provider).submit(envelope.cborHex, expectedHash);
    console.log(`Koios Preprod submission accepted: ${expectedHash}. Confirmation is a separate verification step.`);
    return;
  }

  const project = process.env.BLOCKFROST_PREPROD_PROJECT_ID;
  if (!project || !/^preprod[a-zA-Z0-9]{8,190}$/.test(project))
    throw new Error('Configure a Cardano Preprod Blockfrost project ID');
  const provider = new BlockfrostProvider(project);
  provider.setSubmitTxToBytes(true);
  const timeout = setTimeout(() => {
    console.error('Mesh submission timed out. Reconcile the existing signed transaction before retrying.');
    process.exit(1);
  }, 25_000);
  timeout.unref();
  try {
    let hash: string;
    try { hash = await provider.submitTx(envelope.cborHex); }
    catch { throw new Error('Mesh submission returned an error. Check the existing transaction before retrying.'); }
    if (hash.toLowerCase() !== expectedHash) throw new Error('Provider returned an unexpected transaction hash');
    console.log(`Mesh submission accepted: ${hash}. Confirmation is a separate verification step.`);
  } finally { clearTimeout(timeout); }
}

submit().catch(error => {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'Preprod submission failed');
  process.exitCode = 1;
});
