// Prints what an Airbag transaction proved and paid, from its own events: the Pyth price
// behind a touch, who settled, who was paid how much. The same decoding feeds the app's
// receipt page.
//
//   npm run receipt -- <signature>

import { existsSync } from 'node:fs';

import { type Signature, createSolanaRpc, signature as toSignature } from '@solana/kit';

import {
  Side,
  airbagAddresses,
  eventsFromTransaction,
  fetchMaybeMarket,
  math,
  priceToNumber,
} from '@airbag/client';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const arg = process.argv[2];
if (!arg) {
  console.log('usage: npm run receipt -- <signature>');
  process.exit(1);
}
const sig: Signature = toSignature(arg);
const rpc = createSolanaRpc(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com');
const addrs = await airbagAddresses();

const tx = await rpc
  .getTransaction(sig, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' })
  .send();
if (!tx) {
  console.log('transaction not found (yet)');
  process.exit(1);
}

const time = (t: bigint) => new Date(Number(t) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const usd = (base: bigint) => `$${(Number(base) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

console.log(`transaction ${sig}`);
console.log(`  slot ${tx.slot}, ${tx.blockTime ? time(BigInt(tx.blockTime)) : 'time unknown'}, v${tx.version}, ${tx.meta?.computeUnitsConsumed} CU, fee ${tx.meta?.fee} lamports${tx.meta?.err ? ', FAILED' : ''}`);

const events = eventsFromTransaction(tx, addrs.eventAuthority);
if (events.length === 0) console.log('  no Airbag events');

for (const e of events) {
  switch (e.name) {
    case 'TouchProven': {
      const d = e.data;
      const market = await fetchMaybeMarket(rpc, d.market);
      const level = market.exists ? `$${priceToNumber(market.data.level).toFixed(2)} ` : '';
      console.log(`  TOUCH PROVEN  market ${d.market}`);
      console.log(`    SOL reached ${level}at $${priceToNumber(d.price, d.exponent).toFixed(4)} ± $${priceToNumber(d.conf, d.exponent).toFixed(4)}`);
      console.log(`    Pyth publish time ${time(d.publishTime)}, account ${d.priceAccount} (fully verified)`);
      console.log(`    proven by ${d.prover}, tip ${usd(d.tip)}, event #${d.seq}`);
      break;
    }
    case 'TouchCorrected':
      console.log(`  TOUCH CORRECTED  market ${e.data.market}: earlier touch at ${time(e.data.publishTime)} replaces ${time(e.data.replacedTouchTime)}`);
      break;
    case 'ResolvedNo':
      console.log(`  RESOLVED NO  market ${e.data.market} at ${time(e.data.resolvedAt)}, settled by ${e.data.settler}, tip ${usd(e.data.tip)}`);
      break;
    case 'Claimed':
      console.log(`  PAID  ${usd(e.data.paid)}${e.data.refunded ? ` + ${usd(e.data.refunded)} refunded` : ''} to ${e.data.holder} (sent by ${e.data.claimedBy}), market ${e.data.market}`);
      break;
    case 'Bought': {
      const d = e.data;
      const side = d.side === Side.Yes ? 'Yes' : 'No';
      console.log(`  BOUGHT  ${side} ${usd(d.shares)} of payout for ${usd(d.cost)} by ${d.holder}`);
      console.log(`    touch probability ${(math.toNumber(d.probability) * 100).toFixed(3)}%, price ${(math.toNumber(d.unitPrice) * 100).toFixed(3)}c, spot $${priceToNumber(d.spot).toFixed(4)} at ${time(d.spotTime)}${d.busy ? ', busy level' : ''}`);
      break;
    }
    case 'MarketCreated':
      console.log(`  MARKET  ${e.data.market}: touch ${e.data.direction === 0 ? 'up' : 'down'} to $${priceToNumber(e.data.level).toFixed(2)} by ${time(e.data.deadline)}, opened at $${priceToNumber(e.data.priceAtOpen).toFixed(4)}`);
      break;
    default:
      console.log(`  ${e.name}`, e.data);
  }
}
