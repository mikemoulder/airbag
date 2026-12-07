// Which volatility estimator and which price floor should the pool run? Replays October 2025
// (the backtest's fixture, Coinbase SOL-USD minute candles) once per configuration and scores
// each on the same markets: hourly ladders of 1-hour markets and daily ladders of 1-day ones,
// priced with the program's own math (the bit-identical TypeScript port).
//
// The baseline backtest found the model calibrated overall but wrong in its tails: markets it
// priced near 0.4% touched about 1.9% of the time. Far levels are what Protect sells (a
// liquidation price is far from spot), so the tail is where the pool's real exposure sits.
// Two levers need no program change:
//   1. the keeper's estimator: one three-hour half-life, or the larger of that and a fast
//      estimator, so the pool's volatility rises within the hour a crash starts and still
//      decays slowly;
//   2. min_yes_bps_per_day, an admin parameter: the least a Yes costs per day of cover.
//
//   npm run study:pricing -w @airbag/keeper

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import { math, roundToTick } from '@airbag/client';

import { FastUpVolatility, RealizedVolatility, nextSigmaBps } from '../src/volatility';

const FIXTURE = new URL('../fixtures/sol-usd-coinbase-1m-2025-10.csv.gz', import.meta.url);
const FROM = Date.parse('2025-09-28T00:00:00Z') / 1000;
const SCORED_FROM = Date.parse('2025-10-01T00:00:00Z') / 1000;
const TO = Date.parse('2025-11-01T00:00:00Z') / 1000;
const HOUR = 3_600;
const DAY = 86_400;
const START_SIGMA = 0.75;
const BOUNDS = { minSigmaBps: 2_000, maxSigmaBps: 30_000 };
const HOURLY_OFFSETS = [0.5, 1, 1.5, 2, 3];
const DAILY_OFFSETS = [2.5, 5, 7.5, 10, 15, 20];
const TAIL = 0.02; // a model probability under 2%: the far cover Protect sells

type Bar = { time: number; low: number; high: number; close: number };

const bars: Bar[] = gunzipSync(readFileSync(FIXTURE))
  .toString('utf8')
  .split('\n')
  .filter((line) => /^\d/.test(line))
  .map((line) => {
    const [time, low, high, , close] = line.split(',').map(Number);
    return { time, low, high, close };
  });

/** An estimator as the keeper runs it: observe prices, read one annualized volatility. */
type Estimator = { observe(price: number, time: number): void; sigma(): number; samples: number };

const ESTIMATORS: Record<string, () => Estimator> = {
  'slow (3 h, live today)': () => new RealizedVolatility(10_800, START_SIGMA),
  'fast-up (max of 3 h, 1 h)': () => FastUpVolatility.start(10_800, 3_600, START_SIGMA),
  'fast-up (max of 3 h, 30 min)': () => FastUpVolatility.start(10_800, 1_800, START_SIGMA),
};

/** The volatility in force at each hour, and the spot then, as the keeper would have set it. */
function volatilityPath(make: () => Estimator) {
  const est = make();
  const asset = { sigmaBps: Math.round(START_SIGMA * 10_000), ...BOUNDS, sigmaUpdatedAt: BigInt(FROM) };
  const sigmaAt = new Map<number, number>();
  const spotAt = new Map<number, number>();
  let updates = 0;
  for (const bar of bars) {
    const now = bar.time + 60;
    est.observe(bar.close, now);
    const next = nextSigmaBps(est.sigma(), est.samples, asset, BigInt(now));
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
  return { sigmaAt, spotAt, updates };
}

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

type Scored = { opened: number; seconds: number; probability: number; yesPrice: number; noPrice: number; offered: boolean; touched: boolean };

const toUnits = (usd: number) => BigInt(Math.round(usd * 1e8));

function score(path: ReturnType<typeof volatilityPath>, pricing: math.PricingParams): Scored[] {
  const out: Scored[] = [];
  const open = (opened: number, seconds: number, offset: number, up: boolean) => {
    const spot = path.spotAt.get(opened);
    const sigmaBps = path.sigmaAt.get(opened);
    if (spot === undefined || sigmaBps === undefined) return;
    const levelUnits = roundToTick(toUnits(spot * (up ? 1 + offset / 100 : 1 - offset / 100)));
    const level = Number(levelUnits) / 1e8;
    const q = math.quote(toUnits(spot), levelUnits, sigmaBps, BigInt(seconds), pricing, false);
    let touched = false;
    for (let i = firstBarAt(opened); i < bars.length && bars[i].time < opened + seconds && !touched; i++) {
      touched = up ? bars[i].high >= level : bars[i].low <= level;
    }
    out.push({
      opened,
      seconds,
      probability: math.toNumber(q.probability),
      yesPrice: math.toNumber(q.yesPrice),
      noPrice: math.toNumber(q.noPrice),
      offered: math.yesOffered(q, pricing),
      touched,
    });
  };
  for (let t = SCORED_FROM; t < TO; t += HOUR) {
    for (const o of HOURLY_OFFSETS) for (const up of [true, false]) open(t, HOUR, o, up);
    if (t % DAY === 0) for (const o of DAILY_OFFSETS) for (const up of [true, false]) open(t, DAY, o, up);
  }
  return out;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`;
const pad = (s: string | number, n: number) => String(s).padStart(n);

/** Selling $1 of Yes on every offered market: premiums in, payouts out. */
function book(ms: Scored[]) {
  const sold = ms.filter((m) => m.offered);
  const premiums = sum(sold.map((m) => m.yesPrice));
  const payouts = sold.filter((m) => m.touched).length;
  return { n: sold.length, premiums, payouts, net: premiums - payouts };
}


/** Each day's result: selling $1 of Yes on every offered market, plus $1 of No on every market when `withNo`. */
function dailyPnl(ms: Scored[], withNo = false): number[] {
  const byDay = new Map<number, number>();
  for (const m of ms) {
    const d = Math.floor(m.opened / DAY);
    const yes = m.offered ? m.yesPrice - (m.touched ? 1 : 0) : 0;
    const no = withNo ? m.noPrice - (m.touched ? 0 : 1) : 0;
    byDay.set(d, (byDay.get(d) ?? 0) + yes + no);
  }
  return [...byDay.values()];
}
const stats = (days: number[]) => {
  const mean = sum(days) / days.length;
  const sd = Math.sqrt(sum(days.map((x) => (x - mean) ** 2)) / (days.length - 1));
  return { total: sum(days), worst: Math.min(...days), sd };
};

type Config = { name: string; estimator: string; pricing: math.PricingParams };

function report(c: Config, ms: Scored[]) {
  const all = book(ms);
  const days = dailyPnl(ms);
  const mean = sum(days) / days.length;
  const sd = Math.sqrt(sum(days.map((x) => (x - mean) ** 2)) / (days.length - 1));
  const tailMs = ms.filter((m) => m.probability < TAIL);
  const both = stats(dailyPnl(ms, true));
  const noNet = both.total - all.net;
  const ratio = ms.filter((m) => m.touched).length / sum(ms.map((m) => m.probability));
  console.log(
    `${c.name.padEnd(40)} ${pad(usd(all.premiums), 9)} ${pad(ratio.toFixed(3), 9)} ${pad(usd(all.net), 9)} ${pad(pct(all.net / all.premiums), 7)} ` +
      `${pad(usd(Math.min(...days)), 9)} ${pad(days.filter((x) => x < 0).length, 6)} ${pad(usd(sd), 8)} ${pad((mean / sd).toFixed(2), 7)} ` +
      `${pad(pct(sum(tailMs.map((m) => m.yesPrice)) / tailMs.length), 7)} ${pad(pct(tailMs.filter((m) => m.touched).length / tailMs.length), 8)} ` +
      `| ${pad(usd(noNet), 9)} ${pad(usd(both.total), 9)} ${pad(usd(both.worst), 9)} ${pad(usd(both.sd), 8)}`,
  );
  return all;
}

const paths = new Map(Object.entries(ESTIMATORS).map(([name, make]) => [name, volatilityPath(make)]));
const run = (c: Config) => score(paths.get(c.estimator)!, c.pricing);

console.log(`SOL-USD, October 2025, ${bars.length} minutes; every config prices the same ${HOURLY_OFFSETS.length * 2 * 31 * 24 + DAILY_OFFSETS.length * 2 * 31} markets`);
console.log('Selling $1 of Yes on every offered market. Payouts are the same in every row (touches do not depend on price).\n');
console.log(
  `${'config'.padEnd(40)} ${pad('premiums', 9)} ${pad('hit/exp', 9)} ${pad('net', 9)} ${pad('margin', 7)} ${pad('worst', 9)} ${pad('loss d', 6)} ${pad('day sd', 8)} ${pad('mean/sd', 7)} ${pad('tail px', 7)} ${pad('tail hit', 8)} | ${pad('No net', 9)} ${pad('both net', 9)} ${pad('b. worst', 9)} ${pad('b. sd', 8)}`,
);
const configs: Config[] = [
  ...Object.keys(ESTIMATORS).map((e) => ({ name: e, estimator: e, pricing: math.PRICING_DEFAULT })),
  { name: 'slow (3 h), floor 100 bps/day', estimator: 'slow (3 h, live today)', pricing: { ...math.PRICING_DEFAULT, minYesBpsPerDay: 100 } },
];
const premiumsOf = new Map<string, number>();
for (const c of configs) premiumsOf.set(c.name, report(c, run(c)).premiums);

// The control: the live estimator with its Yes margin raised until it collects what fast-up
// (30 min) collects. Same money from traders, so any difference left is timing alone.
const target = premiumsOf.get('fast-up (max of 3 h, 30 min)')!;
const slow = 'slow (3 h, live today)';
let lo = 11_000;
let hi = 16_000;
for (let k = 0; k < 14; k++) {
  const mid = Math.round((lo + hi) / 2);
  if (book(run({ name: '', estimator: slow, pricing: { ...math.PRICING_DEFAULT, yesMarginBps: mid } })).premiums < target) lo = mid;
  else hi = mid;
}
report({ name: `slow, margin ${(hi / 10_000).toFixed(3)}x (same premiums)`, estimator: slow, pricing: { ...math.PRICING_DEFAULT, yesMarginBps: hi } }, run({ name: '', estimator: slow, pricing: { ...math.PRICING_DEFAULT, yesMarginBps: hi } }));

// The October 10 crash, hour by hour, under each estimator.
console.log('\nvolatility in force on Oct 10, 2025 (UTC), as each estimator would have set it');
const hours = [0, 12, 15, 18, 21, 24].map((h) => Date.parse('2025-10-10T00:00:00Z') / 1000 + h * HOUR);
console.log(`${''.padEnd(31)} ${hours.map((t) => pad(new Date(t * 1000).toISOString().slice(5, 13).replace('T', ' '), 10)).join('')}`);
for (const [name, make] of Object.entries(ESTIMATORS)) {
  const path = volatilityPath(make);
  console.log(`${name.padEnd(31)} ${hours.map((t) => pad(`${((path.sigmaAt.get(t) ?? 0) / 100).toFixed(0)}%`, 10)).join('')}   ${path.updates} updates in the month`);
}
