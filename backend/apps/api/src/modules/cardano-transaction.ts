import { castProtocol, emptyTxBuilderBody, type Metadatum } from '@meshsdk/common';
import {
  addVKeyWitnessSetToTransaction, CardanoSDKSerializer, CredentialType, Crypto, deserializeAddress, deserializeTxUnspentOutput,
  Ed25519PublicKey, Ed25519Signature, fromTxUnspentOutput, HexBlob, resolveTxHash, TransactionWitnessSet,
} from '@meshsdk/core-cst';
import { cardanoAnchorMetadata } from '@lhc/shared/merkle';
import { CARDANO_HASH, type PreprodClient } from '@lhc/shared/cardano-verification';

export function walletInputs(utxos: string[]) {
  return utxos.map(cbor => {
    const { input, output } = fromTxUnspentOutput(deserializeTxUnspentOutput(cbor));
    const addr = deserializeAddress(output.address);
    const credential = addr.asBase()?.getPaymentCredential() ?? addr.asEnterprise()?.getPaymentCredential();
    if (addr.getNetworkId() !== 0 || credential?.type !== CredentialType.KeyHash || output.dataHash || output.scriptRef ||
        output.amount.length !== 1 || output.amount[0].unit !== 'lovelace' || !CARDANO_HASH.test(input.txHash) ||
        !/^[a-f0-9]{56}$/.test(credential.hash) || BigInt(output.amount[0].quantity) < 2_000_000n) return null;
    return { ...input, address: output.address, paymentKeyHash: String(credential.hash), lovelace: output.amount[0].quantity,
      ref: `${input.txHash}#${input.outputIndex}` };
  }).filter(input => input !== null);
}

type WalletInput = ReturnType<typeof walletInputs>[number];

export function buildAnchorTransaction(input: WalletInput, root: string, count: number, expiresSlot: number,
  params: Awaited<ReturnType<PreprodClient['feeParameters']>>) {
  const body = emptyTxBuilderBody();
  const { txHash, outputIndex, address, lovelace } = input;
  const amount = BigInt(lovelace);
  body.network = 'preprod';
  body.inputs = [{ type: 'PubKey', txIn: { txHash, txIndex: outputIndex, address, amount: [{ unit: 'lovelace', quantity: lovelace }] } }];
  body.validityRange = { invalidHereafter: expiresSlot };
  body.expectedNumberKeyWitnesses = 1;
  const metadata = cardanoAnchorMetadata(root, count)['1900'] as Record<string, string | number>;
  body.metadata.set(1900n, new Map<Metadatum, Metadatum>(Object.entries(metadata).map(([key, value]) =>
    [key, typeof value === 'number' ? BigInt(value) : value])));
  const protocol = castProtocol(params);
  const serializer = new CardanoSDKSerializer(protocol);

  // Serialize with one witness to estimate fees. Allow room for CBOR integer
  // widths to change when replacing the estimated fee and return amount.
  body.outputs = [{ address, amount: [{ unit: 'lovelace', quantity: lovelace }] }];
  const estimatedBytes = serializer.serializeTxBodyWithMockSignatures(body, protocol).length / 2 + 16;
  const fee = BigInt(params.minFeeA) * BigInt(estimatedBytes) + BigInt(params.minFeeB);
  if (amount <= fee) throw new Error('The wallet input cannot cover the Preprod transaction fee');
  body.fee = fee.toString();
  const output = { address, amount: [{ unit: 'lovelace', quantity: (amount - fee).toString() }] };
  body.outputs = [output];
  const minimum = BigInt(160 + serializer.serializeOutput(output).length / 2) * BigInt(params.coinsPerUtxoSize);
  if (amount - fee < minimum) throw new Error('The wallet input cannot cover the minimum Preprod return output');
  const unsignedTx = serializer.serializeTxBody(body, protocol);
  if (unsignedTx.length / 2 + 110 > estimatedBytes) throw new Error('Unable to estimate the Preprod witness fee');
  return { unsignedTx, hash: resolveTxHash(unsignedTx), expiresSlot };
}

export async function attachLaceWitness(unsignedTx: string, witness: string, paymentKeyHash: string) {
  await Crypto.ready();
  const transactionHash = resolveTxHash(unsignedTx);
  const vkeys = TransactionWitnessSet.fromCbor(HexBlob(witness)).vkeys()?.values();
  if (vkeys?.length !== 1) throw new Error('Lace must provide one payment key signature');
  const [key, signature] = vkeys[0].toCore();
  const publicKey = Ed25519PublicKey.fromHex(key);
  if (publicKey.hash().hex() !== paymentKeyHash) throw new Error('Lace signed with a different payment key');
  if (!publicKey.verify(Ed25519Signature.fromHex(signature), HexBlob(transactionHash)))
    throw new Error('Lace signature does not match the prepared transaction');
  // Mesh merges only the checked vkey witness into the original body and metadata.
  return { signedTx: addVKeyWitnessSetToTransaction(unsignedTx, witness), transactionHash };
}
