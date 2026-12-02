export const proofDocuments = [
  { id: 'demo-blood-01', label: 'Blood test', hospital: 'Northern Hospital', revision: 1 },
  { id: 'demo-visit-02', label: 'Consultation', hospital: 'Jaffna Teaching Hospital', revision: 1 },
  { id: 'demo-note-03', label: 'Referral note', hospital: 'Venus Hospital', revision: 1 },
] as const;

type ProofDocument = (typeof proofDocuments)[number];
type Commitment = { document: ProofDocument; nonce: Uint8Array<ArrayBuffer>; hash: Uint8Array<ArrayBuffer> };
type MerkleTree = { layers: Uint8Array<ArrayBuffer>[][]; ordered: Commitment[] };
const encoder = new TextEncoder();

function sha256(...pieces: Uint8Array[]) {
  const bytes = new Uint8Array(pieces.reduce((length, piece) => length + piece.length, 0));
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(piece, offset);
    offset += piece.length;
  }
  return crypto.subtle.digest('SHA-256', bytes).then(buffer => new Uint8Array(buffer));
}

export function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function commit(document: Omit<ProofDocument, 'revision'> & { revision: number }, nonce: Uint8Array) {
  const canonical = encoder.encode(JSON.stringify(document, Object.keys(document).sort()));
  const length = new ArrayBuffer(8);
  new DataView(length).setBigUint64(0, BigInt(canonical.length));
  return sha256(encoder.encode('LHC:record:commitment:v1\0'), nonce, new Uint8Array(length), canonical);
}

const leaf = (hash: Uint8Array) => sha256(new Uint8Array([0]), hash);
const parent = (left: Uint8Array, right: Uint8Array) => sha256(new Uint8Array([1]), left, right);

export function generateCommitments(): Promise<Commitment[]> {
  return Promise.all(proofDocuments.map(async document => {
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    return { document, nonce, hash: await commit(document, nonce) };
  }));
}

export async function buildTree(commitments: Commitment[]): Promise<MerkleTree> {
  if (commitments.length !== proofDocuments.length) throw new Error('Expected the three sample commitments');
  const ordered = [...commitments].sort((a, b) => hex(a.hash).localeCompare(hex(b.hash)));
  const layers = [await Promise.all(ordered.map(item => leaf(item.hash)))];

  let current = layers[0];
  while (current.length > 1) {
    const next = [];
    for (let index = 0; index < current.length; index += 2) {
      next.push(parent(current[index], current[index + 1] ?? current[index]));
    }
    current = await Promise.all(next);
    layers.push(current);
  }
  return { ordered, layers };
}

export async function verifyDocument(tree: MerkleTree, documentId: string, tampered: boolean) {
  let index = tree.ordered.findIndex(item => item.document.id === documentId);
  if (index < 0) return false;

  const { document, nonce } = tree.ordered[index];
  const changedDocument = tampered ? { ...document, revision: document.revision + 1 } : document;
  let current = await leaf(await commit(changedDocument, nonce));
  for (const layer of tree.layers.slice(0, -1)) {
    const sibling = layer[index ^ 1] ?? layer[index];
    current = index % 2 === 0 ? await parent(current, sibling) : await parent(sibling, current);
    index = Math.floor(index / 2);
  }
  return hex(current) === hex(tree.layers.at(-1)![0]);
}
