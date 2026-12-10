import 'dotenv/config';
import { midnightChain } from './midnight-chain.js';

async function run() {
  const chain = await midnightChain();
  try {
    switch (process.argv[2]) {
      case 'address': console.log(await chain.address()); break;
      case 'register-dust': console.log(JSON.stringify({ registrationTransactionId: await chain.registerDust() })); break;
      case 'deploy': console.log(JSON.stringify(await chain.deploy())); break;
      case 'confirm': console.log(JSON.stringify(await chain.confirmation(process.argv[3]))); break;
      default: throw new Error('Specify address, register-dust, deploy, or confirm <tx-id>');
    }
  } finally { await chain.close(); }
}

run().catch(() => { console.error('Midnight command failed. Check the network, artifacts, and wallet funding.'); process.exitCode = 1; });
