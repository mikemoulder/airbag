// Saves live /api/protect answers for the sample wallets, served when Phoenix is down.
// Run with the app up: node app/scripts/record-protect.mjs [baseUrl] [wallet ...]

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../src/lib/fixtures/protect.json', import.meta.url));
const [base = 'http://localhost:3000', ...given] = process.argv.slice(2);
const wallets = given.length
  ? given
  : [
      '6qmpC6JnxSQiEpGyqjhDX9JupB6amm55jBZf2iJrssuv',
      'sp1nLqqjVZ1kTusFjJmHp1xHDpH6M4F7KXCr1iJ3xpX',
      'EibQ2VYpzj18qSdEBkmxWVzde7FzamTxVG9rZyY689Yj',
    ];

const saved = JSON.parse(await readFile(file, 'utf8'));
for (const wallet of wallets) {
  const res = await fetch(`${base}/api/protect/${wallet}?live=1`);
  const body = await res.json();
  if (!res.ok || body.source !== 'live') {
    console.log(`${wallet}: not saved (${body.error ?? res.status})`);
    continue;
  }
  saved[wallet] = body;
  const found = body.positions.filter((p) => p.status === 'found').length;
  console.log(`${wallet}: saved ${body.positions.length} SOL positions (${found} with a liquidation price), ${body.others.length} others`);
}
await writeFile(file, `${JSON.stringify(saved, null, 2)}\n`);
