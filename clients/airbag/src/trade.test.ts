// quoteBuy must reject what the program rejects, with the program's reason.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { address } from '@solana/kit';

import { SOL_USD_FEED_HEX, SOL_USD_FEED_ID } from './airbag';
import { Direction, type Market, OperatingState, type Pool, Side } from './generated';
import { costOf, quote } from './math';
import { type MarketKey, type TradeState, earliestDeadline, quoteBuy } from './trade';

const T0 = 1_800_000_000n;
const KEY = address('11111111111111111111111111111111');
const PARAMS = {
  yesMarginBps: 11_000, busyMarginBps: 12_500, noFactorBps: 9_000, minYesBpsPerDay: 5, maxYesPriceBps: 9_900,
  minNoPriceBps: 100, busyThresholdBps: 500, maxMarketLossBps: 1_000, maxPriceAgeSecs: 60, maxConfBps: 100,
  settleGraceSecs: 120, challengeSecs: 30, touchBufferSecs: 5, settleTip: 100_000n, minOrder: 1_000_000n,
};
const pool: Pool = {
  discriminator: new Uint8Array(8), authority: KEY, riskAuthority: KEY, usdcMint: KEY, vault: KEY, shareMint: KEY,
  operatingState: OperatingState.Active, params: PARAMS, reserved: 0n, markedLiabilities: 0n, openMarkets: 0,
  eventSeq: 0n, bump: 0, vaultBump: 0, shareMintBump: 0, padding: new Uint8Array(64),
};
const state = (over: Partial<TradeState> = {}): TradeState => ({
  pool,
  vaultBalance: 100_000_000_000n, // $100k NAV
  asset: {
    discriminator: new Uint8Array(8), pool: KEY, feedId: SOL_USD_FEED_ID, symbol: new Uint8Array(8), exponent: -8,
    levelTick: 1_000_000n, sigmaBps: 7_500, minSigmaBps: 2_000, maxSigmaBps: 30_000, sigmaUpdatedAt: 0n, enabled: true,
    bump: 0, padding: new Uint8Array(32),
  },
  price: { feedId: SOL_USD_FEED_HEX, price: 15_000_000_000n, conf: 7_500_000n, exponent: -8, publishTime: T0 - 10n, fullyVerified: true },
  chainTime: T0,
  market: null,
  ...over,
});
const deadline = earliestDeadline(T0, 86_400n);
const up: MarketKey = { level: 15_300_000_000n, deadline, direction: Direction.Up };
const COVER = 1_000_000_000n; // $1,000 of payout

test('a new market quotes exactly what the program will charge two seconds later', () => {
  const q = quoteBuy(state(), up, Side.Yes, COVER, 100);
  assert.equal(q.problem, null);
  const expected = quote(15_000_000_000n, up.level, 7_500, deadline - T0 - 2n, PARAMS, false);
  assert.equal(q.unitPrice, expected.yesPrice);
  assert.equal(q.cost, costOf(COVER, expected.yesPrice));
  assert.ok(q.maxCost >= q.cost + q.cost / 100n);
});

test('the earliest deadline survives the landing delay on the 5-minute grid', () => {
  const d = earliestDeadline(T0);
  assert.equal(d % 300n, 0n);
  assert.ok(d - T0 >= 360n && d - T0 < 660n);
});

test('rejections follow the program, check by check', () => {
  assert.equal(quoteBuy(state({ pool: { ...pool, operatingState: OperatingState.BuysPaused } }), up, Side.Yes, COVER).problem, 'buys-paused');
  assert.equal(quoteBuy(state(), { ...up, level: 15_300_000_001n }, Side.Yes, COVER).problem, 'level-off-grid');
  assert.equal(quoteBuy(state(), { ...up, deadline: deadline + 1n }, Side.Yes, COVER).problem, 'deadline-off-grid');
  assert.equal(quoteBuy(state(), { ...up, deadline: T0 + 300n }, Side.Yes, COVER).problem, 'deadline-out-of-range');
  const stale = state({ price: { ...state().price, publishTime: T0 - 59n } });
  assert.equal(quoteBuy(stale, up, Side.Yes, COVER).problem, 'price-stale');
  assert.equal(quoteBuy(state(), { ...up, direction: Direction.Down }, Side.Yes, COVER).problem, 'wrong-direction');
  assert.equal(quoteBuy(state(), { ...up, level: 15_000_000_000n }, Side.Yes, COVER).problem, 'already-touched');
  assert.equal(quoteBuy(state(), up, Side.Yes, 999_999n).problem, 'order-too-small');
  // $12,000 of Yes on a 10% move costs about $200, so a touch would lose about $11,800:
  // more than 10% of the $100,000 NAV. $9,000 of cover stays inside the cap.
  const far = { ...up, level: 16_500_000_000n };
  assert.equal(quoteBuy(state(), far, Side.Yes, 12_000_000_000n).problem, 'market-cap');
  assert.equal(quoteBuy(state(), far, Side.Yes, 9_000_000_000n).problem, null);
});

test('Yes is not sold where the cap binds; No still is', () => {
  const near = { ...up, level: 15_001_000_000n, deadline: earliestDeadline(T0, 7n * 86_400n - 600n) };
  assert.equal(quoteBuy(state(), near, Side.Yes, COVER).problem, 'yes-not-offered');
  assert.equal(quoteBuy(state(), near, Side.No, COVER).problem, null);
});

test('an existing market that is resolved or past its deadline takes no buys', () => {
  const m = (over: Partial<Market>): Market => ({
    discriminator: new Uint8Array(8), pool: KEY, asset: KEY, feedId: SOL_USD_FEED_ID, level: up.level,
    direction: Direction.Up, deadline, openedAt: T0 - 100n, creator: KEY, yesShares: 0n, noShares: 0n,
    yesPremiums: 0n, noPremiums: 0n, reserved: 0n, marked: 0n, positions: 0, bump: 0, padding: new Uint8Array(32),
    status: { __kind: 'Open' }, ...over,
  });
  assert.equal(quoteBuy(state({ market: m({ status: { __kind: 'ResolvedNo', resolvedAt: T0 } }) }), up, Side.Yes, COVER).problem, 'market-not-open');
  assert.equal(quoteBuy(state({ market: m({ deadline: T0 + 1n }) }), { ...up, deadline: T0 + 1n }, Side.Yes, COVER).problem, 'market-expired');
  // Busy: Yes payouts above 5% of NAV cost the busy margin.
  const busy = quoteBuy(state({ market: m({ yesShares: 5_000_000_001n }) }), up, Side.Yes, COVER);
  assert.equal(busy.busy, true);
});
