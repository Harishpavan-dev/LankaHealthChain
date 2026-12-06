import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import {
  buildEnterpriseAddress, CborSet, Crypto, deserializeTx, Ed25519PublicKey, Ed25519PublicKeyHex,
  Ed25519SignatureHex, Hash28ByteBase16, TransactionWitnessSet, VkeyWitness,
} from '@meshsdk/core-cst';
import type { PreprodClient } from '@lhc/shared/cardano-verification';
import { buildAnchorTransaction, walletInputs } from './cardano-transaction';

export async function loadSignerWallet(pem: string) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 payment key');
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  if (!x) throw new Error('Missing payment public key');
  const publicKey = Ed25519PublicKeyHex(Buffer.from(x, 'base64url').toString('hex'));
  await Crypto.ready();
  const paymentHash = Ed25519PublicKey.fromHex(publicKey).hash().hex();
  const address = buildEnterpriseAddress(0, Hash28ByteBase16(paymentHash)).toAddress().toBech32();
  return { key, publicKey, paymentHash, address };
}

export function signAnchorDraft(wallet: Awaited<ReturnType<typeof loadSignerWallet>>, utxos: string[],
  batch: { root: string; recordCount: number }, draft: { unsignedTx: string; expiresSlot: number },
  tipSlot: number, fees: Awaited<ReturnType<PreprodClient['feeParameters']>>, maxFee: bigint) {
  if (!Number.isSafeInteger(draft.expiresSlot) || draft.expiresSlot <= tipSlot || draft.expiresSlot > tipSlot + 600 ||
      typeof draft.unsignedTx !== 'string' || !/^(?:[a-f0-9]{2}){1,4096}$/.test(draft.unsignedTx))
    throw new Error('Signing draft is malformed or outside the Preprod validity window');
  const input = walletInputs(utxos).find(row => row.address === wallet.address && row.paymentKeyHash === wallet.paymentHash &&
    buildAnchorTransaction(row, batch.root, batch.recordCount, draft.expiresSlot, fees).unsignedTx === draft.unsignedTx);
  if (!input) throw new Error('The draft is not the expected self-return Merkle anchor');
  const tx = deserializeTx(draft.unsignedTx);
  if (tx.body().fee() > maxFee) throw new Error('The draft exceeds the signing fee limit');
  const signature = Ed25519SignatureHex(sign(null, Buffer.from(tx.getId(), 'hex'), wallet.key).toString('hex'));
  const witness = new TransactionWitnessSet();
  witness.setVkeys(CborSet.fromCore([[wallet.publicKey, signature]], VkeyWitness.fromCore));
  return witness.toCbor();
}
