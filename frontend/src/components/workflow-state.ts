'use client';

import { useState } from 'react';

export type ResultPage<T> = { items: T[]; nextCursor: string | null };

export function useWorkflow() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setPending(false); }
  }
  return { pending, error, run };
}

export function pagePath(path: string, cursor?: string | null) {
  return cursor ? path + '?cursor=' + encodeURIComponent(cursor) : path;
}

export function addPage<T>(previous: ResultPage<T> | null, page: ResultPage<T>, cursor?: string | null) {
  return cursor && previous ? { ...page, items: [...previous.items, ...page.items] } : page;
}
