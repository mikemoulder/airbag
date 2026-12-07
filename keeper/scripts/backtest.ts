// Replays SOL through Airbag's pricing for October 2025, the month of the largest
// liquidation day on record (Oct 10). Minute by minute, the keeper's own volatility
// estimator and update policy move the pool's volatility, exactly as they do on devnet.
// Every hour the pool quotes a ladder of 1-hour markets, and every day at 00:00 UTC a
// ladder of 1-day markets, with the program's own math (the bit-identical TypeScript
// port). Each minute's high and low decide which levels were touched.
//
// It measures three things:
//   1. calibration: the model's touch probabilities against the touches that happened;
//   2. the pool: what selling Yes at its quoted price on every market would have earned,
//      the one-sided book Protect creates, and the worst days;
//   3. touch against close: how many levels a price touched during the day but did not
//      end the day beyond, the cases a hedge settled on the closing price misses.
//
// Prices: Coinbase's public SOL-USD one-minute candles, standing in for Pyth's SOL/USD,
// whose history needs an API key since Pyth's Aug 26, 2026 upgrade. A single venue's
// minute lows and highs reach a little further than Pyth's aggregate price, so touches
// here are, if anything, slightly more frequent than Pyth would show.
//
//   npm run backtest -w @airbag/keeper            reads fixtures/sol-usd-coinbase-1m-2025-10.csv.gz
//   npm run backtest -w @airbag/keeper -- --fetch  downloads the candles again first

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

import { math, roundToTick } from '@airbag/client';

import { FastUpVolatility, nextSigmaBps } from '../src/volatility';

const FIXTURE = new URL('../fixtures/sol-usd-coinbase-1m-2025-10.csv.gz', import.meta.url);
const FROM = Date.parse('2025-09-28T00:00:00Z') / 1000; // three days to warm the estimator up
const SCORED_FROM = Date.parse('2025-10-01T00:00:00Z') / 1000;
const TO = Date.parse('2025-11-01T00:00:00Z') / 1000;
const HOUR = 3_600;
const DAY = 86_400;

// The devnet pool's settings: volatility starts at 75% inside bounds of 20% to 300%,
// and the keeper's estimator uses its configured half-lives: three hours, and thirty minutes
// for the fast estimate it takes when that is higher.
const START_SIGMA_BPS = 7_500;
const BOUNDS = { minSigmaBps: 2_000, maxSigmaBps: 30_000 };
const HALF_LIFE_SECS = 10_800;
const FAST_HALF_LIFE_SECS = 1_800;

// Level offsets from spot, in percent, both directions.
const HOURLY_OFFSETS = [0.5, 1, 1.5, 2, 3];
const DAILY_OFFSETS = [2.5, 5, 7.5, 10, 15, 20];

type Bar = { time: number; low: number; high: number; open: number; close: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (t: number) => new Date(t * 1_000).toISOString().replace('T', ' ').slice(0, 16);

async function fetchBars(): Promise<Bar[]> {
  const bars = new Map<number, Bar>();
  for (let start = FROM; start < TO; start += 300 * 60) {
    const end = Math.min(start + 299 * 60, TO - 60);
    const url =
      'https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=60' +
      `&start=${new Date(start * 1_000).toISOString()}&end=${new Date(end * 1_000).toISOString()}`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { headers: { 'user-agent': 'airbag-backtest' } });
      if (res.ok) {
        for (const [time, low, high, open, close] of (await res.json()) as number[][]) {
          if (time >= FROM && time < TO) bars.set(time, { time, low, high, open, close });
        }
        break;
      }
      if (attempt >= 4) throw new Error(`${url}: HTTP ${res.status}`);
      await sleep(1_000 * 2 ** attempt);
    }
    await sleep(350);
  }
  return [...bars.values()].sort((a, b) => a.time - b.time);
}

function load(): Bar[] {
  const text = gunzipSync(readFileSync(FIXTURE)).toString('utf8');
  return text
    .split('\n')
    .filter((line) => /^\d/.test(line))
    .map((line) => {
      const [time, low, high, open, close] = line.split(',').map(Number);
      return { time, low, high, open, close };
    });
}

if (process.argv.includes('--fetch') || !existsSync(FIXTURE)) {
  const fetched = await fetchBars();
  const csv = [
    `# SOL-USD one-minute candles from Coinbase's public API, fetched ${new Date().toISOString().slice(0, 10)}`,
    '# time (start of the minute, unix seconds),low,high,open,close',
    ...fetched.map((b) => `${b.time},${b.low},${b.high},${b.open},${b.close}`),
  ].join('\n');
  writeFileSync(FIXTURE, gzipSync(`${csv}\n`, { level: 9 }));
  console.log(`saved ${fetched.length} candles to ${FIXTURE.pathname}`);
}

const bars = load();
const expected = (TO - FROM) / 60;
console.log(
  `SOL-USD ${iso(FROM).slice(0, 10)} to ${iso(TO - 60).slice(0, 10)}: ${bars.length} of ${expected} minutes ` +
    '(Coinbase candles, a stand-in for Pyth)\n',
);

// ---------------------------------------------------------------- volatility, minute by minute
// The pool's volatility in force at each hour boundary, as the keeper would have set it.
const estimator = FastUpVolatility.start(HALF_LIFE_SECS, FAST_HALF_LIFE_SECS, START_SIGMA_BPS / 10_000);
const asset = { sigmaBps: START_SIGMA_BPS, ...BOUNDS, sigmaUpdatedAt: BigInt(FROM) };
const sigmaAt = new Map<number, number>();
const spotAt = new Map<number, number>();
let updates = 0;
for (const bar of bars) {
  const now = bar.time + 60;
  estimator.observe(bar.close, now);
  const next = nextSigmaBps(estimator.sigma(), estimator.samples, asset, BigInt(now));
  if (next !== null) {
    asset.sigmaBps = next;
    asset.sigmaUpdatedAt = BigInt(now);
    updates += 1;
  }
  if (now % HOUR === 0) {
    sigmaAt.set(now, asset.sigmaBps);
    spotAt.set(now, bar.close);
  }
}

// ---------------------------------------------------------------- markets
const firstBarAt = (t: number) => {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

type Market = {
  opened: number;
  seconds: number;
  direction: 'up' | 'down';
  offset: number;
  spot: number;
  level: number;
  sigmaBps: number;
  probability: number;
  yesPrice: number;
  noPrice: number;
  offered: boolean;
  touchedAt: number | null;
  beyondAtClose: boolean;
};

const toUnits = (usd: number) => BigInt(Math.round(usd * 1e8)); // Pyth's SOL/USD exponent is -8
const markets: Market[] = [];

function open(opened: number, seconds: number, offset: number, direction: 'up' | 'down') {
  const spot = spotAt.get(opened);
  const sigmaBps = sigmaAt.get(opened);
  if (spot === undefined || sigmaBps === undefined) return;
  const levelUnits = roundToTick(toUnits(spot * (direction === 'up' ? 1 + offset / 100 : 1 - offset / 100)));
  const level = Number(levelUnits) / 1e8;
  const q = math.quote(toUnits(spot), levelUnits, sigmaBps, BigInt(seconds), math.PRICING_DEFAULT, false);
  let touchedAt: number | null = null;
  let last: Bar | null = null;
  for (let i = firstBarAt(opened); i < bars.length && bars[i].time < opened + seconds; i++) {
    const b = bars[i];
    last = b;
    if (touchedAt === null && (direction === 'up' ? b.high >= level : b.low <= level)) touchedAt = b.time;
  }
  if (last === null) return;
  markets.push({
    opened,
    seconds,
    direction,
    offset,
    spot,
    level,
    sigmaBps,
    probability: math.toNumber(q.probability),
    yesPrice: math.toNumber(q.yesPrice),
    noPrice: math.toNumber(q.noPrice),
    offered: math.yesOffered(q, math.PRICING_DEFAULT),
    touchedAt,
    beyondAtClose: direction === 'up' ? last.close >= level : last.close <= level,
  });
}

for (let t = SCORED_FROM; t < TO; t += HOUR) {
  for (const offset of HOURLY_OFFSETS) for (const d of ['up', 'down'] as const) open(t, HOUR, offset, d);
  if (t % DAY === 0) for (const offset of DAILY_OFFSETS) for (const d of ['up', 'down'] as const) open(t, DAY, offset, d);
}

// ---------------------------------------------------------------- report
const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
const usd = (x: number) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`;
const pad = (s: string | number, n: number) => String(s).padStart(n);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

const sigmas = [...sigmaAt.entries()].filter(([t]) => t >= SCORED_FROM).map(([, s]) => s);
console.log(
  `volatility: the keeper's policy set it ${updates} times; through October it ranged ` +
    `${pct(Math.min(...sigmas) / 10_000, 0)} to ${pct(Math.max(...sigmas) / 10_000, 0)}`,
);
for (const day of ['2025-10-10T00:00:00Z', '2025-10-10T21:00:00Z', '2025-10-11T00:00:00Z', '2025-10-12T00:00:00Z']) {
  const t = Date.parse(day) / 1000;
  console.log(`  at ${iso(t)} UTC: ${pct((sigmaAt.get(t) ?? 0) / 10_000, 0)}`);
}

console.log('\n1. calibration: the model probability against the touches that happened');
console.log('   markets      count   expected touches   touched   touched / expected');
const groups: [string, Market[]][] = [
  ['1 hour', markets.filter((m) => m.seconds === HOUR)],
  ['1 day', markets.filter((m) => m.seconds === DAY)],
];
for (const [name, ms] of groups) {
  const exp = sum(ms.map((m) => m.probability));
  const hit = ms.filter((m) => m.touchedAt !== null).length;
  console.log(`   ${name.padEnd(9)} ${pad(ms.length, 8)} ${pad(exp.toFixed(1), 18)} ${pad(hit, 9)} ${pad((hit / exp).toFixed(2), 20)}`);
}
console.log('\n   by model probability   count   mean probability   touched');
const buckets = [0, 0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 1.01];
for (let i = 0; i + 1 < buckets.length; i++) {
  const ms = markets.filter((m) => m.probability >= buckets[i] && m.probability < buckets[i + 1]);
  if (ms.length === 0) continue;
  const mean = sum(ms.map((m) => m.probability)) / ms.length;
  const hit = ms.filter((m) => m.touchedAt !== null).length / ms.length;
  const label = `${pct(buckets[i], 0)} to ${pct(Math.min(buckets[i + 1], 1), 0)}`;
  console.log(`   ${label.padEnd(20)} ${pad(ms.length, 7)} ${pad(pct(mean), 18)} ${pad(pct(hit), 9)}`);
}

console.log('\n   1-day markets by distance   mean probability   mean Yes price   touched (of 31 days)');
for (const offset of DAILY_OFFSETS) {
  const ms = markets.filter((m) => m.seconds === DAY && m.offset === offset);
  const mean = sum(ms.map((m) => m.probability)) / ms.length;
  const price = sum(ms.map((m) => m.yesPrice)) / ms.length;
  const hit = ms.filter((m) => m.touchedAt !== null).length;
  console.log(
    `   ${`${offset}% up or down`.padEnd(27)} ${pad(pct(mean, 2), 16)} ${pad(`${(price * 100).toFixed(2)}c`, 16)} ${pad(`${hit} of ${ms.length} (${pct(hit / ms.length)})`, 21)}`,
  );
}

console.log('\n2. the pool, selling $1 of Yes on every market at its quoted price (all cover, no No to offset it)');
console.log('   markets     sold   premiums    payouts        net   net / premiums');
for (const [name, ms] of groups) {
  const sold = ms.filter((m) => m.offered);
  const premiums = sum(sold.map((m) => m.yesPrice));
  const payouts = sold.filter((m) => m.touchedAt !== null).length;
  console.log(
    `   ${name.padEnd(9)} ${pad(sold.length, 6)} ${pad(usd(premiums), 10)} ${pad(usd(payouts), 10)} ${pad(usd(premiums - payouts), 10)} ${pad(pct((premiums - payouts) / premiums), 16)}`,
  );
}
const byDay = new Map<string, number>();
for (const m of markets.filter((x) => x.offered)) {
  const day = iso(m.opened).slice(0, 10);
  byDay.set(day, (byDay.get(day) ?? 0) + m.yesPrice - (m.touchedAt !== null ? 1 : 0));
}
const days = [...byDay.entries()].sort((a, b) => a[1] - b[1]);
console.log(`   days with a loss: ${days.filter(([, v]) => v < 0).length} of ${days.length}; worst: ${days.slice(0, 3).map(([d, v]) => `${d} ${usd(v)}`).join(', ')}`);
console.log(`   best: ${days.slice(-3).reverse().map(([d, v]) => `${d} ${usd(v)}`).join(', ')}`);
const noBook = markets.map((m) => m.noPrice - (m.touchedAt === null ? 1 : 0));
console.log(`   the same markets sold as No instead: net ${usd(sum(noBook))} on ${markets.length} markets`);

console.log('\n3. touch against close, 1-day markets: levels touched during the day, and those still beyond at the close');
console.log('   direction   offsets       markets   touched   beyond at close   touched, back by the close');
for (const d of ['down', 'up'] as const) {
  const ms = markets.filter((m) => m.seconds === DAY && m.direction === d);
  const touched = ms.filter((m) => m.touchedAt !== null);
  const beyond = ms.filter((m) => m.beyondAtClose);
  console.log(
    `   ${d.padEnd(10)} ${DAILY_OFFSETS.map((o) => `${o}%`).join(' ').padEnd(24)} ${pad(ms.length, 3)} ${pad(touched.length, 9)} ${pad(beyond.length, 17)} ${pad(touched.length - beyond.length, 28)}`,
  );
}

const oct10 = Date.parse('2025-10-10T00:00:00Z') / 1000;
const dayBars = bars.slice(firstBarAt(oct10), firstBarAt(oct10 + DAY));
const lowBar = dayBars.reduce((a, b) => (b.low < a.low ? b : a));
const close = dayBars.at(-1)!.close;
const openPrice = spotAt.get(oct10)!;
console.log(
  `\n   Oct 10, 2025: SOL $${openPrice.toFixed(2)} at 00:00 UTC, low $${lowBar.low.toFixed(2)} at ${iso(lowBar.time).slice(11)} UTC ` +
    `(${pct(lowBar.low / openPrice - 1)}), close $${close.toFixed(2)} (${pct(close / openPrice - 1)})`,
);
console.log('   cover level      below the open   1-day Yes at 00:00   touched at     beyond at close');
for (const m of markets.filter((x) => x.opened === oct10 && x.seconds === DAY && x.direction === 'down')) {
  console.log(
    `   $${m.level.toFixed(2).padEnd(14)} ${pad(`-${m.offset}%`, 14)} ${pad(`${(m.yesPrice * 100).toFixed(2)}c`, 20)} ` +
      `${pad(m.touchedAt === null ? 'no' : `${iso(m.touchedAt).slice(11)} UTC`, 12)} ${pad(m.beyondAtClose ? 'yes' : 'no', 18)}`,
  );
}
