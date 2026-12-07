import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { windowQuery } from './history-window';

const now = 1_796_650_000;

test('a window gets the smallest candle that fits in 300', () => {
  assert.deepEqual(windowQuery(String(now - 3_600), String(now), now), { start: now - 3_600, end: now, granularity: 60 });
  assert.equal(windowQuery(String(now - 86_400), String(now), now)?.granularity, 300);
  assert.equal(windowQuery(String(now - 3 * 86_400), String(now), now)?.granularity, 900);
  assert.equal(windowQuery(String(now - 8 * 86_400), String(now), now)?.granularity, 3_600);
});

test('a window ends no later than now, and malformed or huge windows are refused', () => {
  assert.equal(windowQuery(String(now - 600), String(now + 9_999), now)?.end, now);
  assert.equal(windowQuery('abc', String(now), now), null);
  assert.equal(windowQuery(String(now), String(now - 1), now), null);
  assert.equal(windowQuery(String(now - 40 * 86_400), String(now), now), null);
  assert.equal(windowQuery(null, String(now), now), null);
});
