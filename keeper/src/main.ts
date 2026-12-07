// The Airbag keeper. Every duty it performs is a public instruction anyone could send:
// it holds no power over funds. Its one privileged call, setting volatility, is bounded
// on chain by the admin's band.
//
//   prices   Pyth's devnet SOL/USD account, by subscription and by poll
//   chain    markets, positions, pool and asset, re-read every few seconds and whenever
//            a transaction mentions the program
//   duties   planDuties(): touch proofs first, then expiries, then payouts
//
// Run: npm run keeper   (reads the root .env; see .env.example)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { type Instruction, createClient } from '@solana/kit';
import { solanaRpc } from '@solana/kit-plugin-rpc';
import { signerFromFile } from '@solana/kit-plugin-signer';
import {
  TOKEN_PROGRAM_ADDRESS,
  fetchMaybeToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import {
  AIRBAG_PROGRAM_ADDRESS,
  DEVNET_GENESIS_HASH,
  PYTH_SOL_USD_DEVNET,
  airbagAddresses,
  explainError,
  getRiskSetVolatilityInstruction,
} from '@airbag/client';

import { type Snapshot, chainNow, readSnapshot } from './chain';
import { config } from './config';
import { Executor } from './executor';
import { dollars, log, seconds, short } from './log';
import { type ObservedPrice, planDuties } from './planner';
import { watchPrice } from './price';
import { FastUpVolatility, nextSigmaBps, usablePrice } from './volatility';

const abort = new AbortController();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const client = await createClient()
  .use(signerFromFile(config.keypairPath))
  .use(
    solanaRpc({
      rpcUrl: config.rpcUrl,
      ...(config.rpcSubscriptionsUrl ? { rpcSubscriptionsUrl: config.rpcSubscriptionsUrl } : {}),
      transactionConfig: { version: 1 },
    }),
  );

const genesis = await client.rpc.getGenesisHash().send();
if (genesis !== DEVNET_GENESIS_HASH) throw new Error(`refusing to run: ${config.rpcUrl} is not devnet`);

const addrs = await airbagAddresses();
const keeper = client.identity;
const [keeperUsdc] = await findAssociatedTokenPda({ owner: keeper.address, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
if (!(await fetchMaybeToken(client.rpc, keeperUsdc)).exists) {
  await client.sendTransaction([
    getCreateAssociatedTokenIdempotentInstruction({ payer: keeper, ata: keeperUsdc, owner: keeper.address, mint: addrs.usdcMint }),
  ]);
}

const send = async (instructions: Instruction[]) => (await client.sendTransaction(instructions)).context.signature;
const executor = new Executor({
  send,
  signer: keeper,
  addrs,
  keeperUsdc,
  claimBatch: config.claimBatch,
  settledQuietMs: 3 * config.bookRefreshMs,
});

let snapshot: Snapshot = await readSnapshot(client.rpc, addrs);
let latest: ObservedPrice | null = null;
const volatility = startVolatility();

/** The saved estimate if there is one (a restart keeps what it learned), else a measured seed, else the on-chain value. */
function startVolatility(): FastUpVolatility {
  try {
    const saved = FastUpVolatility.restore(JSON.parse(readFileSync(config.volStatePath, 'utf8')), config.volHalfLifeSecs, config.volFastHalfLifeSecs);
    if (saved) {
      log('keeper', `volatility estimate restored: ${(saved.sigma() * 100).toFixed(1)}% from ${saved.samples} five-minute returns`);
      return saved;
    }
  } catch {
    // no saved estimate yet
  }
  const seed = config.volSeed !== null && config.volSeed >= 0.05 && config.volSeed <= 5 ? config.volSeed : null;
  if (config.volSeed !== null && seed === null) log('warn', `KEEPER_VOL_SEED ${config.volSeed} ignored: give a fraction, 0.65 for 65%`);
  const start = seed ?? snapshot.asset.sigmaBps / 10_000;
  log('keeper', `volatility estimate starts at ${(start * 100).toFixed(1)}% (${seed !== null ? 'KEEPER_VOL_SEED' : 'on chain'}), worth half an hour of returns`);
  return FastUpVolatility.start(config.volHalfLifeSecs, config.volFastHalfLifeSecs, start);
}

log('keeper', `${keeper.address} on ${new URL(config.rpcUrl).host}, program ${short(AIRBAG_PROGRAM_ADDRESS)}, pool ${short(addrs.pool)}`);
log('keeper', `${snapshot.markets.length} markets loaded, sigma ${(snapshot.asset.sigmaBps / 100).toFixed(1)}%, challenge ${snapshot.rules.challengeSecs} s, grace ${snapshot.rules.settleGraceSecs} s`);

function tick(): void {
  executor.dispatch(planDuties(snapshot, latest, chainNow(snapshot), snapshot.rules));
}

// ---- chain snapshots: on a timer, and right after any transaction that mentions the program
let refreshing = false;
let refreshAgain = false;
let lastRefreshMs = 0;
const MIN_REFRESH_GAP_MS = 2_000;
async function refresh(): Promise<void> {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  try {
    const wait = lastRefreshMs + MIN_REFRESH_GAP_MS - Date.now();
    if (wait > 0) await delay(wait);
    lastRefreshMs = Date.now();
    const before = new Set(snapshot.markets.map((m) => m.address));
    snapshot = await readSnapshot(client.rpc, addrs);
    for (const m of snapshot.markets) {
      if (before.has(m.address) || m.data.status.__kind !== 'Open') continue;
      const dir = m.data.direction === 0 ? 'up to' : 'down to';
      log('market', `${short(m.address)} touch ${dir} ${dollars(m.data.level, -8, 2)} by ${new Date(Number(m.data.deadline) * 1000).toISOString().slice(11, 16)} UTC`);
    }
    tick();
  } catch (error) {
    log('error', `chain read failed: ${explainError(error).message}`);
  } finally {
    refreshing = false;
    if (refreshAgain) {
      refreshAgain = false;
      void refresh();
    }
  }
}
const refreshTimer = setInterval(() => void refresh(), config.bookRefreshMs);

void (async () => {
  let backoff = 1_000;
  while (!abort.signal.aborted) {
    try {
      const stream = await client.rpcSubscriptions
        .logsNotifications({ mentions: [AIRBAG_PROGRAM_ADDRESS] }, { commitment: 'confirmed' })
        .subscribe({ abortSignal: abort.signal });
      backoff = 1_000;
      for await (const n of stream) if (!n.value.err) void refresh();
    } catch (error) {
      if (abort.signal.aborted) return;
      log('warn', `program log subscription dropped: ${explainError(error).message}`);
    }
    await delay(backoff);
    backoff = Math.min(backoff * 2, 30_000);
  }
})();

// ---- prices
watchPrice({
  rpc: client.rpc,
  rpcSubscriptions: client.rpcSubscriptions,
  account: PYTH_SOL_USD_DEVNET,
  pollMs: config.pricePollMs,
  quietMs: config.priceQuietMs,
  signal: abort.signal,
  onPrice: (price, source) => {
    latest = price;
    const usable = usablePrice(price, snapshot.rules.maxConfBps);
    if (usable !== null) volatility.observe(usable, Number(price.publishTime));
    const age = price.seenAtMs - Number(price.publishTime) * 1000;
    log('price', `${dollars(price.price)} ±${dollars(price.conf)} published ${seconds(age)} ago (${source})`);
    tick();
  },
  onError: (error, source) => log('warn', `price ${source}: ${explainError(error).message}`),
});

// ---- volatility, as the pool's risk authority
const volTimer = setInterval(() => {
  const bps = nextSigmaBps(volatility.sigma(), volatility.samples, snapshot.asset, chainNow(snapshot));
  if (bps === null) return;
  void executor.setVolatility(
    getRiskSetVolatilityInstruction({
      signer: keeper,
      pool: addrs.pool,
      asset: addrs.asset,
      eventAuthority: addrs.eventAuthority,
      program: AIRBAG_PROGRAM_ADDRESS,
      sigmaBps: bps,
    }),
    snapshot.asset.sigmaBps,
    bps,
  );
}, 60_000);

// ---- status and metrics
function writeMetrics(): void {
  const s = executor.stats;
  const open = snapshot.markets.filter((m) => m.data.status.__kind === 'Open').length;
  const waiting = [...snapshot.positions.values()].reduce((n, list) => n + list.length, 0);
  log(
    'status',
    `${open} open markets, ${waiting} positions to close, sigma est ${(volatility.sigma() * 100).toFixed(1)}% (${volatility.leader()} leads, ${volatility.samples} five-minute returns) · ` +
      `proofs ${s.ok['settle-touch']}/${s.sent['settle-touch']}, expiries ${s.ok['settle-no']}, positions closed ${s.positionsClosed}`,
  );
  mkdirSync(new URL('.', config.metricsPath), { recursive: true });
  writeFileSync(
    config.metricsPath,
    JSON.stringify({ at: new Date().toISOString(), keeper: keeper.address, latestPrice: latest && { price: latest.price.toString(), publishTime: latest.publishTime.toString() }, sigmaEstimate: volatility.sigma(), ...s }, null, 2),
  );
  writeFileSync(config.volStatePath, JSON.stringify(volatility.state()));
}
const statusTimer = setInterval(writeMetrics, 60_000);

function stop(): void {
  abort.abort();
  [refreshTimer, volTimer, statusTimer].forEach(clearInterval);
  writeMetrics();
  log('keeper', 'stopped');
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

tick();
