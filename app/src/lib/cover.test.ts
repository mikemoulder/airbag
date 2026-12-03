import assert from 'node:assert/strict';
import { test } from 'node:test';

import { coverDirection, coverLevel, largestFitting, ticksToLevel } from './cover.ts';

const TICK = 1_000_000n; // Airbag's SOL level tick: $0.01 at exponent -8

test('Phoenix ticks convert to Pyth units exactly', () => {
  // Hawkeye's answer for a public SOL short on Dec 3: 9716 ticks, tick size 100, 2 base lot decimals.
  assert.equal(ticksToLevel(9716n, 100n, 2), 9_716_000_000n); // $97.16
  assert.equal(ticksToLevel(4444n, 100n, 2), 4_444_000_000n); // $44.44
  // Below -2 base lot decimals the shift divides: 1234 * 100 * 10^(-4 - 6) USD = $0.00001234.
  assert.equal(ticksToLevel(1234n, 100n, -4), 1_234n);
});

test('a long is covered by a fall, a short by a rise', () => {
  assert.equal(coverDirection('long'), 'down');
  assert.equal(coverDirection('short'), 'up');
});

test('cover levels round toward the current price, so they touch no later than liquidation', () => {
  // A long liquidated at $44.440001 is covered at $44.45: a fall reaches it first.
  assert.equal(coverLevel(4_444_000_100n, 'long', TICK), 4_445_000_000n);
  // A short liquidated at $97.169999 is covered at $97.16: a rise reaches it first.
  assert.equal(coverLevel(9_716_999_900n, 'short', TICK), 9_716_000_000n);
  // Prices on the grid stay where they are.
  assert.equal(coverLevel(9_716_000_000n, 'short', TICK), 9_716_000_000n);
  assert.equal(coverLevel(4_444_000_000n, 'long', TICK), 4_444_000_000n);
  assert.throws(() => coverLevel(0n, 'long', TICK), RangeError);
});

test('largestFitting finds the same amount as a full scan', () => {
  const step = 1_000_000n;
  for (const limit of [0n, 1n, 7_000_000n, 7_500_000n, 10_000_000_000n, 14_272_000_000n]) {
    const fits = (amount: bigint) => amount <= limit;
    const lo = 1_000_000n;
    const hi = 14_272_000_000n;
    let scan = 0n;
    for (let a = lo; a <= hi && a <= limit; a += step) scan = a;
    assert.equal(largestFitting(lo, hi, step, fits), scan, `limit ${limit}`);
  }
});

test('largestFitting asks a predicate only O(log n) times', () => {
  let calls = 0;
  const result = largestFitting(1_000_000n, 1_000_000_000_000n, 1_000_000n, (a) => {
    calls++;
    return a <= 123_456_000_000n;
  });
  assert.equal(result, 123_456_000_000n);
  assert.ok(calls <= 22, `${calls} calls`);
});

test('largestFitting rounds its bounds to whole steps', () => {
  assert.equal(largestFitting(1_500_000n, 9_900_000n, 1_000_000n, () => true), 9_000_000n);
  assert.equal(largestFitting(1_500_000n, 1_900_000n, 1_000_000n, () => true), 0n);
});
