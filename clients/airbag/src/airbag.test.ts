// The TypeScript reader must see a Pyth account exactly as the program does.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { address } from '@solana/kit';

import { PYTH_RECEIVER, SOL_USD_FEED_HEX, gridDeadline, readPriceUpdate, roundToTick } from './airbag';

const fixture = new Uint8Array(
  readFileSync(new URL('../../../programs/airbag/tests/fixtures/pyth-sol-usd-devnet.bin', import.meta.url)),
);

test('reads the captured devnet SOL/USD account like the program', () => {
  const p = readPriceUpdate(PYTH_RECEIVER, fixture);
  assert.ok(p);
  assert.equal(p.feedId, SOL_USD_FEED_HEX);
  assert.equal(p.price, 6_592_053_192n);
  assert.equal(p.conf, 5_677_658n);
  assert.equal(p.exponent, -8);
  assert.equal(p.publishTime, 1_796_310_066n);
  assert.equal(p.fullyVerified, true);
});

test('rejects accounts the program would reject', () => {
  assert.equal(readPriceUpdate(address('11111111111111111111111111111111'), fixture), null);
  const wrongType = fixture.slice();
  wrongType[0] ^= 1;
  assert.equal(readPriceUpdate(PYTH_RECEIVER, wrongType), null);
});

test('grids', () => {
  assert.equal(roundToTick(6_592_053_192n), 6_592_000_000n);
  assert.equal(gridDeadline(1_800_000_001n, 300n), 1_800_000_600n);
  assert.equal(gridDeadline(1_800_000_000n, 300n), 1_800_000_300n);
});
