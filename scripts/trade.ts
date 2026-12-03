// Buys Yes or No on a SOL touch market from the command line, creating the market when
// it is the first buy. Used to exercise the live path end to end, and to set up the
// "near level, short deadline" market the demo settles on camera.
//
//   npm run trade -- <yes|no> <offset %> <minutes> <payout $>
//   npm run trade -- yes 0.1 10 50     Yes on SOL touching spot +0.1% within ~10 minutes,
//                                      paying $50 if it does
//   npm run trade -- no -2 1440 200    No on SOL touching spot -2% within a day
//
// Signs with TRADER_KEYPAIR_PATH (default: the admin key). Devnet only. Tops up test
// USDC from the program's faucet when the balance is short.

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';

import { createClient } from '@solana/kit';
import { solanaRpc } from '@solana/kit-plugin-rpc';
import { signerFromFile } from '@solana/kit-plugin-signer';
import {
  TOKEN_PROGRAM_ADDRESS,
  fetchMaybeToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import {
  DEVNET_GENESIS_HASH,
  Direction,
  MIN_MARKET_SECS,
  PYTH_SOL_USD_DEVNET,
  Side,
  airbagAddresses,
  buyInstructions,
  directionFor,
  earliestDeadline,
  explainError,
  fetchMaybePosition,
  getDevnetClaimTestUsdcInstruction,
  marketAndPosition,
  math,
  priceToNumber,
  quoteBuy,
  readTradeState,
  roundToTick,
} from '@airbag/client';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);
const home = (p: string) => (p.startsWith('~/') ? `${homedir()}${p.slice(1)}` : p);

const [sideArg, offsetArg, minutesArg, payoutArg] = process.argv.slice(2);
if (!['yes', 'no'].includes(sideArg ?? '') || !offsetArg || !minutesArg || !payoutArg) {
  console.log('usage: npm run trade -- <yes|no> <offset %> <minutes> <payout $>');
  process.exit(1);
}
const side = sideArg === 'yes' ? Side.Yes : Side.No;
const offsetPct = Number(offsetArg);
const minutes = BigInt(Math.round(Number(minutesArg)));
const shares = BigInt(Math.round(Number(payoutArg) * 1e6));

const client = await createClient()
  .use(signerFromFile(home(process.env.TRADER_KEYPAIR_PATH || process.env.ADMIN_KEYPAIR_PATH || '~/.config/solana/airbag-admin.json')))
  .use(solanaRpc({ rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', transactionConfig: { version: 1 } }));
if ((await client.rpc.getGenesisHash().send()) !== DEVNET_GENESIS_HASH) throw new Error('refusing to sign: not devnet');

const addrs = await airbagAddresses();
const trader = client.identity;
const usd = (base: bigint) => `$${(Number(base) / 1e6).toFixed(2)}`;

// The level and deadline come from the current price and clock.
const now = await readTradeState(client.rpc, addrs, null);
const spot = now.price.price;
const level = roundToTick(BigInt(Math.round(Number(spot) * (1 + offsetPct / 100))), now.asset.levelTick);
const direction = directionFor(spot, level);
if (direction === null) throw new Error('level rounds onto spot; use a larger offset');
// At least `minutes` away (and at least 6), rounded up to the 5-minute grid.
const wanted = minutes * 60n - 60n;
const deadline = earliestDeadline(now.chainTime, wanted > MIN_MARKET_SECS ? wanted : MIN_MARKET_SECS);
const key = { level, deadline, direction };
const { market, position } = await marketAndPosition(addrs, key, trader.address);

// Quote from one consistent read, including the market if someone already opened it.
const state = await readTradeState(client.rpc, addrs, market);
const q = quoteBuy(state, key, side, shares, 200);
const dir = direction === Direction.Up ? 'up to' : 'down to';
console.log(`SOL ${priceToNumber(state.price.price).toFixed(4)} (Pyth, ${state.chainTime - state.price.publishTime} s old)`);
console.log(`market ${market}: touch ${dir} $${priceToNumber(level).toFixed(2)} by ${new Date(Number(deadline) * 1000).toISOString()}`);
console.log(`${sideArg} for ${usd(shares)} of payout: touch probability ${(math.toNumber(q.probability) * 100).toFixed(2)}%, price ${(math.toNumber(q.unitPrice) * 100).toFixed(3)}c, cost ${usd(q.cost)}, max ${usd(q.maxCost)}${q.busy ? ' (busy level)' : ''}`);
if (q.problem) {
  console.log(`the program would reject this: ${q.problem}`);
  process.exit(1);
}

// Test USDC for the premium, then the buy.
const [traderUsdc] = await findAssociatedTokenPda({ owner: trader.address, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
const held = await fetchMaybeToken(client.rpc, traderUsdc);
const balance = held.exists ? held.data.amount : 0n;
try {
  if (balance < q.maxCost) {
    const r = await client.sendTransaction([
      getCreateAssociatedTokenIdempotentInstruction({ payer: trader, ata: traderUsdc, owner: trader.address, mint: addrs.usdcMint }),
      getDevnetClaimTestUsdcInstruction({ claimer: trader, testUsdcMint: addrs.usdcMint, claimerUsdc: traderUsdc, amount: 1_000_000_000n }),
    ]);
    console.log(`claimed $1,000 of test USDC · ${r.context.signature}`);
  }
  const instructions = await buyInstructions({
    buyer: trader,
    addrs,
    key,
    side,
    shares,
    maxCost: q.maxCost,
    priceAccount: PYTH_SOL_USD_DEVNET,
    createMarket: state.market === null,
    openPosition: !(await fetchMaybePosition(client.rpc, position)).exists,
  });
  const r = await client.sendTransaction(instructions);
  console.log(`bought · https://explorer.solana.com/tx/${r.context.signature}?cluster=devnet`);
} catch (error) {
  const e = explainError(error);
  console.log(`failed: ${e.name ? `${e.name}: ` : ''}${e.message}`);
  for (const line of (e.logs ?? []).slice(-8)) console.log(`    ${line}`);
  process.exit(1);
}
