// The TypeScript port must reproduce the Rust crate to the last unit: the program
// charges exactly what the browser quoted, from the same Pyth price.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PRICING_DEFAULT, costOf, quote } from './math.ts';

type Vector = {
  spot: string;
  level: string;
  sigmaBps: number;
  seconds: string;
  busy: boolean;
  shares: string;
  probability: string;
  yesPrice: string;
  noPrice: string;
  yesCost: string;
  noCost: string;
};

const file = new URL('../../../crates/airbag-math/vectors.json', import.meta.url);
const { quotes } = JSON.parse(readFileSync(file, 'utf8')) as { quotes: Vector[] };

test('matches all golden vectors from the Rust crate bit for bit', () => {
  assert.equal(quotes.length, 500);
  for (const v of quotes) {
    const q = quote(BigInt(v.spot), BigInt(v.level), v.sigmaBps, BigInt(v.seconds), PRICING_DEFAULT, v.busy);
    const at = `spot ${v.spot} level ${v.level} sigma ${v.sigmaBps} seconds ${v.seconds}`;
    assert.equal(q.probability.toString(), v.probability, `probability, ${at}`);
    assert.equal(q.yesPrice.toString(), v.yesPrice, `yes price, ${at}`);
    assert.equal(q.noPrice.toString(), v.noPrice, `no price, ${at}`);
    assert.equal(costOf(BigInt(v.shares), q.yesPrice).toString(), v.yesCost, `yes cost, ${at}`);
    assert.equal(costOf(BigInt(v.shares), q.noPrice).toString(), v.noCost, `no cost, ${at}`);
  }
});

test('reproduces the spec example: a 1.156% touch, $12.72 per $1,000 of cover', () => {
  // SOL at $150, a 10x long liquidated at $135.75, sigma 75%, one day.
  const q = quote(15_000_000_000n, 13_575_000_000n, 7_500, 86_400n, PRICING_DEFAULT, false);
  const p = Number(q.probability) / 1e12;
  assert.ok(p > 0.01155 && p < 0.01157, `probability ${p}`);
  const cost = Number(costOf(1_000_000_000n, q.yesPrice)) / 1e6;
  assert.ok(Math.abs(cost - 12.715) < 0.001, `cost ${cost}`);
});
