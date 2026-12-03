import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { type Address, address } from '@solana/kit';

import { Direction, type Market, type Position, SOL_USD_FEED_HEX, SOL_USD_FEED_ID } from '@airbag/client';

import { type Book, type ObservedPrice, type Rules, planDuties } from './planner';
import { RealizedVolatility, SECONDS_PER_YEAR, nextSigmaBps } from './volatility';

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

test('the volatility estimate converges to the volatility of the returns it sees', () => {
  // Deterministic returns of +-s every 32 s: per-second variance s^2/32.
  const s = 0.0007;
  const v = new RealizedVolatility(3_600, 0.3);
  let p = 68;
  for (let i = 0; i < 2_000; i++) {
    p *= Math.exp(i % 2 ? s : -s);
    v.observe(p, 1_000 + 32 * i);
  }
  const expected = Math.sqrt(((s * s) / 32) * SECONDS_PER_YEAR);
  assert.ok(Math.abs(v.sigma() - expected) / expected < 0.01, `${v.sigma()} vs ${expected}`);
});

test('a long gap restarts the return chain instead of counting a stale jump', () => {
  const v = new RealizedVolatility(3_600, 0.5);
  v.observe(68, 0);
  v.observe(80, 10_000);
  assert.equal(v.samples, 0);
  assert.ok(Math.abs(v.sigma() - 0.5) < 1e-12);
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
