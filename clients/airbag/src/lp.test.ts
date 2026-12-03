// The LP share math must round exactly like liquidity.rs, always in the pool's favour.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { sharesForDeposit, usdcForShares, withdrawableShares } from './lp';

const USDC = 1_000_000n; // $1
const NAV = 100_000n * USDC; // the devnet pool
const SUPPLY = 100_000_000_000_000n; // $100k deposited into an empty pool: 1e9 shares per $1

test('the first deposit mints 1,000 shares per base unit, the virtual offset', () => {
  assert.equal(sharesForDeposit(100_000n * USDC, 0n, 0n), 100_000n * USDC * 1_000n);
  assert.equal(sharesForDeposit(100_000n * USDC, 0n, 0n), SUPPLY);
});

test('a deposit and an immediate withdrawal never return more than went in', () => {
  for (const amount of [1n, 7n, USDC, 123_456_789n, 50_000n * USDC]) {
    for (const nav of [NAV, NAV + 13n, NAV - 999_999n, NAV * 3n]) {
      const shares = sharesForDeposit(amount, SUPPLY, nav);
      const back = usdcForShares(shares, SUPPLY + shares, nav + amount);
      assert.ok(back <= amount, `deposit ${amount} at nav ${nav} returned ${back}`);
    }
  }
});

test('shares never claim more than the pool holds', () => {
  for (const nav of [0n, 1n, NAV, NAV / 7n]) {
    assert.ok(usdcForShares(SUPPLY, SUPPLY, nav) <= nav);
  }
});

test('a withdrawal is cut to the free capital, as the program requires', () => {
  const held = SUPPLY / 4n; // $25k at par
  assert.equal(withdrawableShares(held, SUPPLY, NAV, NAV), held);
  const free = 10_000n * USDC;
  const shares = withdrawableShares(held, SUPPLY, NAV, free);
  assert.ok(usdcForShares(shares, SUPPLY, NAV) <= free);
  assert.ok(usdcForShares(shares + 1n, SUPPLY, NAV) > free);
  assert.equal(withdrawableShares(held, SUPPLY, NAV, 0n), 0n);
});
