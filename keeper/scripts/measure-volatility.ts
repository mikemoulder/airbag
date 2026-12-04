// Reproduces the measurements quoted in src/volatility.ts from a file of logged prices:
// realized volatility over return spans of 1 to 32 updates, the fit of
// sigma^2 + 2 * noise^2 / dt that separates price noise from volatility, and the
// estimator replayed from two starts beside the per-update design it replaced.
//
//   npm run measure:vol -w @airbag/keeper [-- prices.csv]

import { readFileSync } from 'node:fs';

import { RealizedVolatility, SECONDS_PER_YEAR } from '../src/volatility';

const file = process.argv[2] ?? new URL('../fixtures/sol-usd-devnet-2026-12-04.csv', import.meta.url);
const prices = readFileSync(file, 'utf8')
  .split('\n')
  .filter((line) => /^\d/.test(line))
  .map((line) => {
    const [time, price, conf] = line.split(',').map(Number);
    return { time, price, conf };
  });
const hours = (prices.at(-1)!.time - prices[0].time) / 3_600;
console.log(`${prices.length} prices over ${hours.toFixed(2)} hours\n`);

// Realized volatility from returns spanning k updates (overlapping), skipping spans
// broken by a gap.
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const lags = [1, 2, 4, 8, 16, 32].map((k) => {
  let squares = 0;
  let secs = 0;
  let n = 0;
  for (let i = 0; i + k < prices.length; i++) {
    const dt = prices[i + k].time - prices[i].time;
    if (dt > 160 * k) continue;
    squares += Math.log(prices[i + k].price / prices[i].price) ** 2;
    secs += dt;
    n += 1;
  }
  return { k, span: secs / n, variance: (squares / secs) * SECONDS_PER_YEAR };
});
console.log('updates  mean span  realized volatility');
for (const l of lags) console.log(`${String(l.k).padStart(7)}  ${l.span.toFixed(0).padStart(7)} s  ${pct(Math.sqrt(l.variance)).padStart(8)}`);

// Least squares of annualized variance on 1 / span: variance = sigma^2 + 2 * noise^2 * year / span.
const xs = lags.map((l) => 1 / l.span);
const ys = lags.map((l) => l.variance);
const mx = xs.reduce((a, b) => a + b) / xs.length;
const my = ys.reduce((a, b) => a + b) / ys.length;
const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
const sigma = Math.sqrt(my - slope * mx);
const noise = Math.sqrt(slope / (2 * SECONDS_PER_YEAR));
const at = (span: number) => Math.sqrt(sigma ** 2 + slope / span);
console.log(`\nfit: volatility ${pct(sigma)}, noise ${(noise * 100).toFixed(3)}% per price`);
console.log(`noise adds ${((at(32) - sigma) * 100).toFixed(1)} points at 32 s, ${((at(300) - sigma) * 100).toFixed(1)} at 300 s`);
const conf = prices.map((p) => p.conf / p.price).sort((a, b) => a - b);
console.log(`Pyth confidence: median ${(conf[conf.length >> 1] * 100).toFixed(3)}%, widest ${(conf.at(-1)! * 100).toFixed(3)}%`);

// The estimator replayed, reading at each full hour and at the end. The per-update design
// it replaced is the same ratio with no minimum span, a one-hour half-life and the start
// worth a whole window (H / ln 2): what a plain EWMA amounts to.
function replay(label: string, v: RealizedVolatility) {
  const reads: string[] = [];
  for (const p of prices) {
    v.observe(p.price, p.time);
    const h = Math.floor((p.time - prices[0].time) / 3_600);
    if (h > reads.length) reads.push(`${h}h ${pct(v.sigma())}`);
  }
  console.log(`${label.padEnd(44)} ${reads.join(', ')}; end ${pct(v.sigma())} (${v.samples} returns)`);
}
console.log('');
replay('five-minute, from the on-chain 145.2%', new RealizedVolatility(10_800, 1.452));
replay('five-minute, from 80%', new RealizedVolatility(10_800, 0.8));
replay('per-update (replaced), from 145.2%', new RealizedVolatility(3_600, 1.452, { priorSecs: 3_600 / Math.LN2, minReturnSecs: 0, maxGapSecs: 300 }));
