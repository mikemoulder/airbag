// The whole life of two markets on a local fork of devnet, in about a minute, with no
// waiting for SOL to move:
//
//   npm run e2e:surfpool
//
// Surfpool forks devnet: the deployed program, the pool, its vault and the Pyth SOL/USD
// account are cloned on first read. On the fork this script owns the oracle: it rewrites
// the cloned PriceUpdateV2 account (same owner, same Full verification, a new price and
// publish time), so the program's checks run unchanged against prices we choose.
//
//   1. A trader buys Yes on SOL rising 1% and No on SOL falling 1%, $100 of payout each.
//   2. The real keeper (keeper/src/main.ts, as a child process) starts with a key made a
//      moment ago: every duty it performs is a public instruction.
//   3. Pyth's account is rewritten with a price above the Yes level. The keeper proves
//      the touch.
//   4. The clock jumps past the challenge window, the deadline and the grace period. The
//      keeper pays the Yes holder, resolves the other market No and pays its No holder.
//
// After every step the backing invariant is checked: the vault holds at least what the
// pool reserves, and the pool's reserve is the sum of its markets'. Nothing here is sent
// to devnet: the script refuses any RPC that is not the local fork.

import { type ChildProcess, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { createClient, createKeyPairSignerFromBytes, createSolanaRpc, lamports } from '@solana/kit';
import { solanaRpc } from '@solana/kit-plugin-rpc';
import { signer } from '@solana/kit-plugin-signer';
import { TOKEN_PROGRAM_ADDRESS, fetchMaybeToken, findAssociatedTokenPda } from '@solana-program/token';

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
  fetchMaybeMarket,
  fetchMaybePosition,
  marketAndPosition,
  priceToNumber,
  quoteBuy,
  readTradeState,
  roundToTick,
} from '@airbag/client';

import { readSnapshot } from '../keeper/src/chain';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const PORT = 18_899;
const LOCAL = `http://127.0.0.1:${PORT}`;
const LOCAL_WS = `ws://127.0.0.1:${PORT + 1}`;
const SOURCE = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const PAYOUT = 100_000_000n; // $100 of payout per position
const started = Date.now();
const since = () => `${((Date.now() - started) / 1000).toFixed(1).padStart(5)} s`;
const say = (line: string) => console.log(`${since()}  ${line}`);
const usd = (base: bigint) => `$${(Number(base) / 1e6).toFixed(2)}`;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const work = mkdtempSync(path.join(tmpdir(), 'airbag-surfpool-'));
const children: ChildProcess[] = [];
let failed = false;

function fail(message: string): never {
  throw new Error(message);
}

async function call<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(LOCAL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error) fail(`${method}: ${body.error.message}`);
  return body.result as T;
}

/** A fresh ed25519 keypair as the 64 bytes Solana tools read (seed, then public key). */
function freshKeypairBytes(): Uint8Array {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return new Uint8Array([...seed, ...pub]);
}

function startSurfpool(): ChildProcess {
  const child = spawn(
    'surfpool',
    ['start', '--rpc-url', SOURCE, '--no-tui', '--no-studio', '--no-deploy', '-p', String(PORT), '-w', String(PORT + 1), '--tpu-quic-port', '0', '-y'],
    { env: { ...process.env, NO_DNA: '1' }, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  children.push(child);
  return child;
}

async function waitForFork() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await call<string>('getHealth', [])) === 'ok') return;
    } catch {}
    await delay(500);
  }
  fail(`Surfpool did not answer on ${LOCAL} within 30 s (is it installed? surfpool --version)`);
}

const addrs = await airbagAddresses();
const rpc = createSolanaRpc(LOCAL);

/** The backing invariant, as the program states it, read from the fork. */
async function checkBacking(step: string) {
  const snap = await readSnapshot(rpc, addrs);
  const vault = BigInt((await rpc.getTokenAccountBalance(addrs.vault, { commitment: 'confirmed' }).send()).value.amount);
  const sum = snap.markets.reduce((total, m) => total + m.data.reserved, 0n);
  if (vault < snap.pool.reserved) fail(`${step}: vault ${usd(vault)} below reserved ${usd(snap.pool.reserved)}`);
  if (sum !== snap.pool.reserved) fail(`${step}: markets reserve ${usd(sum)}, pool says ${usd(snap.pool.reserved)}`);
  say(`backing holds ${step}: vault ${usd(vault)} >= reserved ${usd(snap.pool.reserved)} = the sum over ${snap.markets.length} markets`);
}

/** Chain time on the fork. */
async function forkTime(): Promise<bigint> {
  return (await readTradeState(rpc, addrs, null)).chainTime;
}

/** Rewrites the cloned Pyth account: same owner, discriminator, verification and feed; a new price and publish time. */
async function setPythPrice(price: bigint, publishTime: bigint) {
  const account = await rpc.getAccountInfo(PYTH_SOL_USD_DEVNET, { encoding: 'base64', commitment: 'confirmed' }).send();
  if (!account.value) fail('the Pyth account did not clone');
  const data = Buffer.from(account.value.data[0], 'base64');
  data.writeBigInt64LE(price, 73); // price
  data.writeBigUInt64LE(price / 5_000n, 81); // conf: 0.02%, inside the pool's limit
  data.writeBigInt64LE(publishTime, 93); // publish_time
  data.writeBigInt64LE(publishTime - 1n, 101); // prev_publish_time
  await call('surfnet_setAccount', [PYTH_SOL_USD_DEVNET, { data: data.toString('hex') }]);
}

async function timeTravel(toSecs: bigint) {
  await call('surfnet_timeTravel', [{ absoluteTimestamp: Number(toSecs) * 1000 }]);
  const now = await forkTime();
  if (now < toSecs) fail(`time travel to ${toSecs} left the clock at ${now}`);
}

async function waitFor<T>(what: string, timeoutMs: number, probe: () => Promise<T | null>): Promise<T> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = await probe();
    if (value !== null) return value;
    await delay(500);
  }
  fail(`timed out after ${timeoutMs / 1000} s waiting for ${what}`);
}

try {
  // ---- the fork --------------------------------------------------------------------
  say(`forking devnet from ${new URL(SOURCE).host} with Surfpool on ${LOCAL}`);
  startSurfpool();
  await waitForFork();
  const genesis = await rpc.getGenesisHash().send();
  if (genesis !== DEVNET_GENESIS_HASH) fail(`the fork reports genesis ${genesis}, not devnet's`);

  const traderSigner = await createKeyPairSignerFromBytes(freshKeypairBytes());
  const keeperBytes = freshKeypairBytes();
  const keeperSigner = await createKeyPairSignerFromBytes(keeperBytes);
  const keeperFile = path.join(work, 'keeper.json');
  writeFileSync(keeperFile, JSON.stringify([...keeperBytes]), { mode: 0o600 });

  for (const who of [traderSigner.address, keeperSigner.address]) {
    await rpc.requestAirdrop(who, lamports(2_000_000_000n)).send();
  }
  await call('surfnet_setTokenAccount', [traderSigner.address, addrs.usdcMint, { amount: 1_000_000_000, state: 'initialized' }]);
  const trader = await createClient()
    .use(signer(traderSigner))
    .use(solanaRpc({ rpcUrl: LOCAL, rpcSubscriptionsUrl: LOCAL_WS, transactionConfig: { version: 1 } }));
  const [traderUsdc] = await findAssociatedTokenPda({ owner: traderSigner.address, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const balance = async () => {
    const held = await fetchMaybeToken(trader.rpc, traderUsdc, { commitment: 'confirmed' });
    return held.exists ? held.data.amount : 0n;
  };
  const startBalance = await balance();
  say(`trader ${traderSigner.address.slice(0, 4)}.. holds ${usd(startBalance)} of test USDC; keeper key ${keeperSigner.address.slice(0, 4)}.. made just now`);

  // Pyth's account is cloned once and then stands still: give it a fresh publish time.
  const cloned = await readTradeState(trader.rpc, addrs, null);
  const spot = cloned.price.price;
  await setPythPrice(spot, await forkTime());
  say(`Pyth SOL/USD cloned at $${priceToNumber(spot).toFixed(4)}, republished at the fork's clock`);
  await checkBacking('after the fork');

  // ---- 1. two buys -----------------------------------------------------------------
  const state0 = await readTradeState(trader.rpc, addrs, null);
  const deadline = earliestDeadline(state0.chainTime, MIN_MARKET_SECS);
  const plan = [
    { label: 'Yes, SOL rises 1%', side: Side.Yes, level: roundToTick(spot + spot / 100n, state0.asset.levelTick) },
    { label: 'No, SOL falls 1%', side: Side.No, level: roundToTick(spot - spot / 100n, state0.asset.levelTick) },
  ];
  let premiums = 0n;
  const bought: { label: string; side: Side; market: Awaited<ReturnType<typeof marketAndPosition>>['market']; position: Awaited<ReturnType<typeof marketAndPosition>>['position']; level: bigint }[] = [];
  for (const p of plan) {
    const direction = directionFor(spot, p.level) ?? fail('level rounds onto spot');
    const key = { level: p.level, deadline, direction };
    const { market, position } = await marketAndPosition(addrs, key, traderSigner.address);
    const state = await readTradeState(trader.rpc, addrs, market);
    const q = quoteBuy(state, key, p.side, PAYOUT, 200);
    if (q.problem) fail(`the program would reject ${p.label}: ${q.problem}`);
    const instructions = await buyInstructions({
      buyer: trader.identity,
      addrs,
      key,
      side: p.side,
      shares: PAYOUT,
      maxCost: q.maxCost,
      priceAccount: PYTH_SOL_USD_DEVNET,
      createMarket: state.market === null,
      openPosition: !(await fetchMaybePosition(trader.rpc, position)).exists,
    });
    await trader.sendTransaction(instructions);
    premiums += q.cost;
    bought.push({ label: p.label, side: p.side, market, position, level: p.level });
    const dir = direction === Direction.Up ? 'up to' : 'down to';
    say(`bought ${p.label}: touch ${dir} $${priceToNumber(p.level).toFixed(2)} by ${new Date(Number(deadline) * 1000).toISOString().slice(11, 19)} UTC, ${usd(PAYOUT)} payout for ${usd(q.cost)}`);
  }
  const afterBuys = await balance();
  say(`premiums charged ${usd(startBalance - afterBuys)} (quoted ${usd(premiums)}; each buy reprices on chain at its own slot)`);
  await checkBacking('after both buys');

  // ---- 2. the keeper ---------------------------------------------------------------
  const keeper = spawn('npx', ['tsx', 'src/main.ts'], {
    cwd: new URL('../keeper/', import.meta.url),
    env: {
      ...process.env,
      SOLANA_RPC_URL: LOCAL,
      SOLANA_WS_URL: LOCAL_WS,
      KEEPER_KEYPAIR_PATH: keeperFile,
      KEEPER_STATE_DIR: path.join(work, 'keeper-state'),
      KEEPER_BOOK_REFRESH_MS: '2000',
      KEEPER_PRICE_POLL_MS: '1000',
      KEEPER_PRICE_QUIET_MS: '2000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(keeper);
  const keeperLines: string[] = [];
  for (const stream of [keeper.stdout, keeper.stderr]) {
    createInterface({ input: stream! }).on('line', (line) => {
      keeperLines.push(line);
      // Its duties are the story; its minute-by-minute status lines are not.
      if (/ (TOUCH|expired|paid|failed|error|keeper) /i.test(line)) console.log(`${since()}    keeper | ${line.slice(9)}`);
    });
  }
  await waitFor('the keeper to load the book', 60_000, async () => (keeperLines.some((l) => / markets loaded/.test(l)) ? true : null));

  // ---- 3. the touch ----------------------------------------------------------------
  const [yes, no] = bought;
  const touchPrice = yes.level + yes.level / 2_000n; // 0.05% through the level
  await delay(6_000); // past the 5 s touch buffer, so the Yes lot pays rather than refunds
  const touchTime = await forkTime();
  await setPythPrice(touchPrice, touchTime);
  const wroteAt = Date.now();
  say(`Pyth now reads $${priceToNumber(touchPrice).toFixed(4)}, through the Yes level`);
  const proven = await waitFor('the keeper to prove the touch', 30_000, async () => {
    const m = await fetchMaybeMarket(trader.rpc, yes.market, { commitment: 'confirmed' });
    return m.exists && m.data.status.__kind === 'ResolvedYes' ? m.data.status : null;
  });
  say(`touch proven on chain ${((Date.now() - wroteAt) / 1000).toFixed(1)} s after the price changed, at publish time ${proven.touchTime}, by ${proven.prover.slice(0, 4)}.. (the keeper)`);
  if (proven.prover !== keeperSigner.address) fail('the touch was proven by someone other than this keeper');
  await checkBacking('after the proof');

  // ---- 4. the clock jumps: claims, the No resolution and its payout -----------------
  const snap = await readSnapshot(trader.rpc, addrs);
  const jumpTo = deadline + BigInt(snap.rules.settleGraceSecs) + 5n;
  await timeTravel(jumpTo);
  say(`clock moved to ${new Date(Number(jumpTo) * 1000).toISOString().slice(11, 19)} UTC: past the ${snap.rules.challengeSecs} s challenge, the deadline and the ${snap.rules.settleGraceSecs} s grace`);
  await waitFor('both positions to be paid and closed', 90_000, async () => {
    const [a, b] = await Promise.all([fetchMaybePosition(trader.rpc, yes.position), fetchMaybePosition(trader.rpc, no.position)]);
    return !a.exists && !b.exists ? true : null;
  });
  const noMarket = await fetchMaybeMarket(trader.rpc, no.market, { commitment: 'confirmed' });
  if (!noMarket.exists || noMarket.data.status.__kind !== 'ResolvedNo') fail(`the No market is ${noMarket.exists ? noMarket.data.status.__kind : 'gone'}`);
  const endBalance = await balance();
  say(`trader holds ${usd(endBalance)}: ${usd(afterBuys)} after the buys + ${usd(endBalance - afterBuys)} paid`);
  if (endBalance - afterBuys !== 2n * PAYOUT) fail(`expected exactly ${usd(2n * PAYOUT)} paid`);
  for (const m of [yes.market, no.market]) {
    const after = await fetchMaybeMarket(trader.rpc, m, { commitment: 'confirmed' });
    if (after.exists && after.data.reserved !== 0n) fail(`market ${m} still reserves ${usd(after.data.reserved)} with no positions left`);
  }
  await checkBacking('after every payout');
  say('PASS: buy, touch proof, Yes payout, No resolution and No payout, backing checked at every step');
} catch (error) {
  failed = true;
  const e = explainError(error);
  console.log(`${since()}  FAIL: ${e.name ? `${e.name}: ` : ''}${e.message}`);
  for (const line of (e.logs ?? []).slice(-8)) console.log(`        ${line}`);
} finally {
  for (const child of children.reverse()) child.kill('SIGTERM');
  await delay(500);
  rmSync(work, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
