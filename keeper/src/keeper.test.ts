import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { type Address, address } from '@solana/kit';

import { Direction, type Market, type Position, SOL_USD_FEED_HEX, SOL_USD_FEED_ID } from '@airbag/client';

import { type Book, type ObservedPrice, type Rules, planDuties } from './planner';
import { FastUpVolatility, RealizedVolatility, SECONDS_PER_YEAR, nextSigmaBps, usablePrice } from './volatility';

const T0 = 1_800_000_000n;
const RULES: Rules = { assetExponent: -8, maxConfBps: 100, settleGraceSecs: 120, challengeSecs: 30 };
const SYSTEM = address('11111111111111111111111111111111');
const M1 = address('So11111111111111111111111111111111111111112');
const M2 = address('SysvarC1ock11111111111111111111111111111111');
const P1 = address('SysvarRent111111111111111111111111111111111');
const P2 = address('Stake11111111111111111111111111111111111111');

function market(over: Partial<Market>): Market {
  return {
    discriminator: new Uint8Array(8),
    pool: SYSTEM,
    asset: SYSTEM,
    feedId: SOL_USD_FEED_ID,
    level: 15_100_000_000n,
    direction: Direction.Up,
    deadline: T0 + 600n,
    openedAt: T0,
    creator: SYSTEM,
    yesShares: 0n,
    noShares: 0n,
    yesPremiums: 0n,
    noPremiums: 0n,
    reserved: 0n,
    marked: 0n,
    positions: 0,
    bump: 255,
    padding: new Uint8Array(32),
    status: { __kind: 'Open' },
    ...over,
  };
}

function position(m: Address, holder: Address): Position {
  return {
    discriminator: new Uint8Array(8),
    market: m,
    holder,
    yesShares: 1n,
    noShares: 0n,
    noCost: 0n,
    yesLotCount: 1,
    bump: 255,
    yesLots: [],
  };
}

const price = (p: bigint, t: bigint): ObservedPrice => ({
  account: SYSTEM,
  seenAtMs: 0,
  feedId: SOL_USD_FEED_HEX,
  price: p,
  conf: 7_000_000n,
  exponent: -8,
  publishTime: t,
  fullyVerified: true,
});

const book = (markets: Book['markets'], positions: [Address, Address][] = []): Book => ({
  markets,
  positions: new Map(
    markets.map((m) => [m.address, positions.filter(([mk]) => mk === m.address).map(([mk, p]) => ({ address: p, data: position(mk, SYSTEM) }))]),
  ),
});

test('a touching price inside the window plans a settlement, first', () => {
  const b = book([
    { address: M1, data: market({ status: { __kind: 'ResolvedNo', resolvedAt: T0 } }) },
    { address: M2, data: market({}) },
  ], [[M1, P1]]);
  const duties = planDuties(b, price(15_100_000_000n, T0 + 30n), T0 + 40n, RULES);
  assert.deepEqual(duties.map((d) => d.kind), ['settle-touch', 'claim']);
  assert.equal(duties[0].key, `touch:${M2}:${T0 + 30n}`);
});

test('no touch, no duty, until deadline plus grace plus margin', () => {
  const b = book([{ address: M1, data: market({}) }]);
  const below = price(15_000_000_000n, T0 + 30n);
  assert.deepEqual(planDuties(b, below, T0 + 600n + 122n, RULES), []);
  assert.deepEqual(planDuties(b, below, T0 + 600n + 123n, RULES).map((d) => d.kind), ['settle-no']);
});

test('a touch published after the deadline cannot prove; the market expires instead', () => {
  const b = book([{ address: M1, data: market({}) }]);
  const late = price(15_200_000_000n, T0 + 601n);
  assert.deepEqual(planDuties(b, late, T0 + 800n, RULES).map((d) => d.kind), ['settle-no']);
});

test('payouts wait for the challenge window on Yes, and cover every open position', () => {
  const yes = market({
    status: { __kind: 'ResolvedYes', touchTime: T0 + 30n, price: 1n, conf: 1n, prover: SYSTEM, resolvedAt: T0 + 40n },
  });
  const b = book([{ address: M1, data: yes }], [[M1, P1], [M1, P2]]);
  assert.deepEqual(planDuties(b, null, T0 + 71n, RULES), []);
  assert.deepEqual(planDuties(b, null, T0 + 72n, RULES).map((d) => d.key), [`claim:${P1}`, `claim:${P2}`]);
});

test('a missing price never blocks expiries or payouts', () => {
  const b = book([{ address: M1, data: market({}) }]);
  assert.deepEqual(planDuties(b, null, T0 + 723n, RULES).map((d) => d.kind), ['settle-no']);
});

/** A seeded random walk: SOL as geometric Brownian motion sampled every 32 s (devnet's
 * Pyth cadence), optionally with independent noise on each published price. */
function walk(sigma: number, steps: number, noise = 0, seed = 7): { price: number; time: number }[] {
  let x = seed >>> 0;
  const uniform = () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  const dt = 32;
  const step = sigma * Math.sqrt(dt / SECONDS_PER_YEAR);
  let logPrice = Math.log(68);
  const out = [];
  for (let i = 0; i < steps; i++) {
    logPrice += step * normal() - (step * step) / 2;
    out.push({ price: Math.exp(logPrice + noise * normal()), time: 1_000 + dt * i });
  }
  return out;
}

test('the volatility estimate converges to the volatility of the walk it watches', () => {
  // A day's half-life over 15 days of prices: the start (150%) is long forgotten and
  // about 780 five-minute returns carry the weight, so the estimate sits close to 60%.
  const v = new RealizedVolatility(86_400, 1.5);
  for (const p of walk(0.6, 40_000)) v.observe(p.price, p.time);
  assert.equal(v.samples, 3_999); // a return every ten prices: 320 s, the first span of 300 s or more
  assert.ok(Math.abs(v.sigma() - 0.6) / 0.6 < 0.1, `${v.sigma()} vs 0.6`);
});

test('five-minute returns keep price noise out of the estimate; 32 s returns do not', () => {
  // Noise of 0.045% per price, about Pyth's median confidence for SOL on devnet (Dec 4).
  const prices = walk(0.6, 40_000, 0.00045);
  const coarse = new RealizedVolatility(86_400, 0.6);
  const fine = new RealizedVolatility(86_400, 0.6, { minReturnSecs: 0 });
  for (const p of prices) {
    coarse.observe(p.price, p.time);
    fine.observe(p.price, p.time);
  }
  // Expected: sqrt(0.36 + 2 * 0.00045^2 * year / dt), about 0.63 at 320 s and 0.87 at 32 s.
  assert.ok(Math.abs(coarse.sigma() - 0.6) / 0.6 < 0.12, `five-minute ${coarse.sigma()}`);
  assert.ok(fine.sigma() > 0.6 * 1.3, `32 s ${fine.sigma()}`);
});

test('a wrong start weighs half an hour of returns, not a whole half-life window', () => {
  // Every five-minute return moves exactly s, so the data say sigma = s * sqrt(year / 300).
  const s = 0.0025;
  const truth = s * Math.sqrt(SECONDS_PER_YEAR / 300);
  const start = 1.45;
  const v = new RealizedVolatility(10_800, start);
  for (let i = 0, p = 68; i <= 12; i++, p *= Math.exp(i % 2 ? s : -s)) v.observe(p, 1_000 + 300 * i);
  assert.equal(v.samples, 12);
  // The start's share of the variance after an hour: 1_800 * 2^(-1/3) against the
  // returns' 300 * (1 - 2^(-1/3)) / (1 - 2^(-1/36)), about 0.31. A plain EWMA keeps 0.79.
  const share = (v.sigma() ** 2 - truth ** 2) / (start ** 2 - truth ** 2);
  assert.ok(Math.abs(share - 0.306) < 0.005, `share ${share}`);
});

test('a return covers five minutes, and a long gap restarts the chain instead of counting a stale jump', () => {
  const v = new RealizedVolatility(10_800, 0.5);
  v.observe(68, 0);
  v.observe(69, 32);
  assert.equal(v.samples, 0);
  v.observe(69.5, 320);
  assert.equal(v.samples, 1);
  const after = v.sigma();
  v.observe(80, 10_000);
  v.observe(80.1, 10_032);
  assert.equal(v.samples, 1);
  assert.equal(v.sigma(), after);
});

test('a price whose confidence the program would refuse moves nothing', () => {
  const at = (conf: bigint) => ({ price: 6_800_000_000n, conf, exponent: -8 });
  assert.equal(usablePrice(at(6_800_000n), 100), 68); // 0.1%: inside a 1% limit
  assert.equal(usablePrice(at(68_000_000n), 100), 68); // exactly 1%
  assert.equal(usablePrice(at(68_000_001n), 100), null);
  assert.equal(usablePrice({ price: 0n, conf: 0n, exponent: -8 }, 100), null);
});

test('the estimate survives a restart through its saved state', () => {
  const v = new RealizedVolatility(10_800, 0.8);
  for (const p of walk(0.6, 3_000)) v.observe(p.price, p.time);
  const saved = JSON.parse(JSON.stringify(v.state()));
  const back = RealizedVolatility.restore(saved, 10_800);
  assert.ok(back);
  assert.equal(back.sigma(), v.sigma());
  assert.equal(back.samples, v.samples);
  const next = walk(0.6, 3_400).slice(3_000);
  for (const p of next) {
    v.observe(p.price, p.time);
    back.observe(p.price, p.time);
  }
  assert.equal(back.sigma(), v.sigma());
  assert.equal(RealizedVolatility.restore({ ...saved, weightedSecs: 0 }, 10_800), null);
  assert.equal(RealizedVolatility.restore({ ...saved, weightedSquares: Number.NaN }, 10_800), null);
});

test('on six hours of real devnet prices, a stale start fades within the hour', () => {
  const prices = readFileSync(new URL('../fixtures/sol-usd-devnet-2026-12-04.csv', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => /^\d/.test(line))
    .map((line) => line.split(',').map(Number));
  // The per-update design this replaced: no minimum span, a one-hour half-life, and the
  // start worth a whole window, which is what a plain EWMA amounts to.
  const before = new RealizedVolatility(3_600, 1.452, { priorSecs: 3_600 / Math.LN2, minReturnSecs: 0, maxGapSecs: 300 });
  const now = new RealizedVolatility(10_800, 1.452);
  let hour: number[] = [];
  for (const [time, price] of prices) {
    before.observe(price, time);
    now.observe(price, time);
    if (hour.length === 0 && time - prices[0][0] >= 3_600) hour = [before.sigma(), now.sigma()];
  }
  const pct = (x: number) => Math.round(x * 1_000) / 10;
  // The keeper ran the old design on these prices and logged 118.0% after an hour, 92.1% at the end.
  assert.deepEqual([pct(hour[0]), pct(before.sigma())], [118.0, 92.1]);
  assert.deepEqual([pct(hour[1]), pct(now.sigma())], [96.4, 80.1]);
});

/** A calm walk, then a burst at three times the volatility, then calm again, continuous in price and time. */
function regimes(parts: [sigma: number, steps: number][]): { price: number; time: number }[] {
  const out: { price: number; time: number }[] = [];
  parts.forEach(([sigma, steps], k) => {
    const last = out.at(-1);
    for (const p of walk(sigma, steps, 0, 11 + k)) {
      out.push({ price: last ? (p.price * last.price) / 68 : p.price, time: last ? last.time + p.time - 1_000 + 32 : p.time });
    }
  });
  return out;
}

test('fast-up volatility rises within the hour a burst starts, and decays at the slow pace after', () => {
  const calm = 0.6;
  const prices = regimes([
    [calm, 1_350], // 12 hours calm
    [calm * 3, 113], // one hour at three times the volatility
    [calm, 900], // 8 hours calm
  ]);
  const slow = new RealizedVolatility(10_800, calm);
  const up = FastUpVolatility.start(10_800, 1_800, calm);
  let atBurstEnd: [number, number] = [0, 0];
  let leaderAtBurstEnd = '';
  prices.forEach((p, i) => {
    slow.observe(p.price, p.time);
    up.observe(p.price, p.time);
    if (i === 1_350 + 113 - 1) {
      atBurstEnd = [slow.sigma(), up.sigma()];
      leaderAtBurstEnd = up.leader();
    }
  });
  // One hour into the burst (seeded walk: slow 82%, fast-up 109%) fast-up leads by a clear margin.
  assert.equal(leaderAtBurstEnd, 'fast');
  assert.ok(atBurstEnd[1] > calm * 1.6, `fast-up ${atBurstEnd[1]}`);
  assert.ok(atBurstEnd[1] > atBurstEnd[0] * 1.2, `fast-up ${atBurstEnd[1]} vs slow ${atBurstEnd[0]}`);
  // Eight calm hours later the slow estimate leads again: cover gets cheaper at the slow pace.
  assert.equal(up.leader(), 'slow');
  assert.ok(up.sigma() >= slow.sigma());
  assert.ok(up.sigma() < calm * 1.35, `after the burst ${up.sigma()}`);
});

test('fast-up volatility in calm prices leans high only a little', () => {
  const up = FastUpVolatility.start(10_800, 1_800, 0.6);
  const slow = new RealizedVolatility(10_800, 0.6);
  for (const p of walk(0.6, 5_400)) {
    up.observe(p.price, p.time);
    slow.observe(p.price, p.time);
  }
  // Seeded walk: slow 62.5%, fast-up 69.9%, about 12% above.
  assert.ok(up.sigma() >= slow.sigma());
  assert.ok(up.sigma() < slow.sigma() * 1.25, `${up.sigma()} vs ${slow.sigma()}`);
});

test('fast-up volatility survives a restart, and takes over a saved single estimate', () => {
  const up = FastUpVolatility.start(10_800, 1_800, 0.8);
  const prices = walk(0.6, 3_400);
  for (const p of prices.slice(0, 3_000)) up.observe(p.price, p.time);
  const back = FastUpVolatility.restore(JSON.parse(JSON.stringify(up.state())), 10_800, 1_800);
  assert.ok(back);
  for (const p of prices.slice(3_000)) {
    up.observe(p.price, p.time);
    back.observe(p.price, p.time);
  }
  assert.equal(back.sigma(), up.sigma());
  assert.equal(back.samples, up.samples);

  // The keeper's state file from before this estimator: one plain estimate.
  const single = new RealizedVolatility(10_800, 0.8);
  for (const p of prices) single.observe(p.price, p.time);
  const moved = FastUpVolatility.restore(JSON.parse(JSON.stringify(single.state())), 10_800, 1_800);
  assert.ok(moved);
  assert.equal(moved.sigma(), single.sigma());
  assert.equal(moved.samples, single.samples);
  assert.equal(FastUpVolatility.restore({ slow: single.state(), fast: { ...single.state(), weightedSecs: 0 } }, 10_800, 1_800), null);
  assert.equal(FastUpVolatility.restore(null, 10_800, 1_800), null);
});

test('volatility is sent only with enough samples, time and change, inside the bounds', () => {
  const asset = { sigmaBps: 7_500, minSigmaBps: 2_000, maxSigmaBps: 30_000, sigmaUpdatedAt: T0 };
  assert.equal(nextSigmaBps(0.9, 10, asset, T0 + 1_000n), null);
  assert.equal(nextSigmaBps(0.9, 40, asset, T0 + 100n), null);
  assert.equal(nextSigmaBps(0.78, 40, asset, T0 + 1_000n), null);
  assert.equal(nextSigmaBps(0.9, 40, asset, T0 + 1_000n), 9_000);
  assert.equal(nextSigmaBps(5, 40, asset, T0 + 1_000n), 30_000);
  assert.equal(nextSigmaBps(0.05, 40, asset, T0 + 1_000n), 2_000);
});
