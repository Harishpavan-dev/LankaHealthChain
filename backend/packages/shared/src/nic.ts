import { createCipheriv, createHmac, randomBytes } from 'node:crypto';

export function normalizeNic(input: string): string {
  const nic = input.trim().replace(/[ \t]/g, '').toUpperCase();
  if (!/^(?:[0-9]{9}[VX]|[0-9]{12})$/.test(nic)) throw new Error('Enter a valid Sri Lankan NIC');
  return nic;
}

export function nicFamily(nic: string, birthYear: string): string {
  if (nic.length === 12 && nic.startsWith(birthYear)) return nic;
  if (nic.length === 10 && nic.startsWith(birthYear.slice(-2))) {
    return birthYear.slice(0, 2) + nic.slice(0, 5) + '0' + nic.slice(5, 9);
  }
  throw new Error('NIC and year of birth do not match');
}

export function keyBytes(value: string | undefined, label: string): Buffer {
  if (!value || !/^[a-f\d]{64}$/i.test(value)) throw new Error(`${label} requires a 32-byte hex key`);
  return Buffer.from(value, 'hex');
}

export function nicIndex(nic: string, kind: 'verified' | 'family', secret: Buffer): string {
  return createHmac('sha256', secret).update(`lhc:nic:${kind}:v1\0`).update(nic).digest('hex');
}

export function sealNic(nic: string, patientId: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`lhc:nic:v1:${patientId}`));
  const encrypted = Buffer.concat([cipher.update(nic, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), encrypted].map(part =>
    typeof part === 'string' ? part : part.toString('base64url')).join('.');
}

export function maskNic(nic: string): string {
  return '•'.repeat(nic.length - 3) + nic.slice(-3);
}
