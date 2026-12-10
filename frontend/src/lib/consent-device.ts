'use client';

import { api, auth } from './auth';

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function openDeviceStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const db = indexedDB.open('lankahealthchain-consent', 1);
    db.onupgradeneeded = () => db.result.createObjectStore('devices');
    db.onsuccess = () => resolve(db.result);
    db.onerror = () => reject(new Error('Consent device storage is unavailable'));
  });
}

async function device(subject: string, enroll: boolean): Promise<CryptoKeyPair> {
  const db = await openDeviceStore();
  try {
    const existing = await new Promise<CryptoKeyPair | undefined>((resolve, reject) => {
      const read = db.transaction('devices').objectStore('devices').get(subject);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(new Error('Could not read your consent device'));
    });
    if (existing) return existing;
    if (!enroll) throw new Error('Use the browser originally enrolled for consent');
    const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair;
    try {
      await new Promise<void>((resolve, reject) => {
        const write = db.transaction('devices', 'readwrite');
        write.objectStore('devices').add(keys, subject);
        write.oncomplete = () => resolve();
        write.onabort = () => reject(write.error);
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'ConstraintError') return device(subject, false);
      throw new Error('Could not save your consent device');
    }
    return keys;
  } finally { db.close(); }
}

export async function signedDecision(id: string, action: 'grant' | 'revoke') {
  const subject = auth.tokenParsed?.sub;
  if (!subject) throw new Error('Sign in to your patient account first');
  if (!crypto.subtle || !window.indexedDB) throw new Error('A secure browser with device storage is required');
  const keys = await device(subject, action === 'grant');
  if (action === 'grant') {
    const message = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lhc:enroll-consent-device:v1\0' + subject));
    await api('/patients/me/consent-device', {
      method: 'POST', body: JSON.stringify({
        publicKey: hex(await crypto.subtle.exportKey('raw', keys.publicKey)),
        signature: hex(await crypto.subtle.sign('Ed25519', keys.privateKey, message)),
      }),
    });
  }
  const path = action === 'grant' ? `/access-requests/${id}/grant-challenge` : `/consents/${id}/revoke-challenge`;
  const { message, expiresAt } = await api<{ message: string; expiresAt: number }>(path, { method: 'POST' });
  if (!/^[a-f0-9]{64}$/.test(message)) throw new Error('Invalid consent signing challenge');
  const bytes = Uint8Array.from(message.match(/../g)!, byte => Number.parseInt(byte, 16));
  return { expiresAt, signature: hex(await crypto.subtle.sign('Ed25519', keys.privateKey, bytes)) };
}
