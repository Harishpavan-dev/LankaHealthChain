import 'dotenv/config';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createPrismaClient } from '@lhc/database';
import { hex32Pattern } from '@lhc/shared/midnight-consent';
import { parseListenPort, requiredConfig } from '@lhc/shared/runtime-config';
import { midnightChain, type ChainScope } from './midnight-chain.js';
import { consentMailer } from './consent-email.js';
import { consentJobs } from './consent-jobs.js';

async function main() {
  const database = createPrismaClient(requiredConfig('DATABASE_URL'));
  const address = requiredConfig('MIDNIGHT_CONTRACT_ADDRESS');
  const token = requiredConfig('MIDNIGHT_VERIFIER_TOKEN');
  if (!hex32Pattern.test(address) || !hex32Pattern.test(token)) throw new Error('Invalid Midnight verifier configuration');
  const mail = consentMailer(database);
  const chain = await midnightChain();
  const work = consentJobs(database, chain, address);
  const authHeader = Buffer.from(`Bearer ${token}`);
  let inflight = 0;
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (supplied.length !== authHeader.length || !timingSafeEqual(authHeader, supplied)) { res.writeHead(401).end(); return; }
    if (req.method !== 'POST' || req.url !== '/verify-consent') { res.writeHead(404).end(); return; }
    if (inflight >= 20) { res.writeHead(503).end(); return; }
    inflight++;
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        const chunk = Buffer.from(part);
        size += chunk.length;
        if (size > 1024) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString()) as ChainScope;
      if (input.address !== address || ![input.key, input.scope, input.patientKey].every(value =>
        typeof value === 'string' && hex32Pattern.test(value)) || !Number.isSafeInteger(input.expiry) || input.expiry <= 0) {
        res.writeHead(400).end(); return;
      }
      const result = await chain.read(input);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ verified: result.active }));
    } catch { res.writeHead(503).end(); }
    finally { inflight--; }
  });
  server.listen(parseListenPort(process.env.MIDNIGHT_VERIFIER_PORT ?? '4300'), process.env.MIDNIGHT_VERIFIER_HOST ?? '127.0.0.1');

  let stopping = false;
  const stop = () => { stopping = true; server.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  async function poll(run: () => Promise<void>, label: string) {
    while (!stopping) {
      try { await run(); }
      catch { console.error(`${label} cycle failed; retrying`); }
      if (!stopping) await delay(2500);
    }
  }
  try { await Promise.all([poll(mail, 'Consent email'), poll(work, 'Midnight consent')]); }
  finally { await chain.close(); await database.$disconnect(); }
}

main().catch(() => { console.error('Consent worker startup failed. Check its deployment configuration.'); process.exitCode = 1; });
