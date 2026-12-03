// What the Markets board offers: deadlines on the program's 5-minute grid, and price
// levels spread by the asset's own volatility so the rows run from likely to unlikely
// whatever the deadline. Pure functions of chain state; the quotes are the program's
// math (bit-exact), so the board shows what a buy would actually cost.

import {
  DEADLINE_GRID_SECS,
  Direction,
  MAX_MARKET_SECS,
  MIN_MARKET_SECS,
  type Market,
  type PoolParams,
  marketKeyId,
  math,
} from '@airbag/client';

export type DeadlineChoice = { id: string; label: string; deadline: bigint };

/** Seconds a buy needs to land, so a deadline chosen now is still valid on chain. */
const LANDING_MARGIN_SECS = 90n;

const up = (t: bigint) => ((t + DEADLINE_GRID_SECS - 1n) / DEADLINE_GRID_SECS) * DEADLINE_GRID_SECS;
const down = (t: bigint) => (t / DEADLINE_GRID_SECS) * DEADLINE_GRID_SECS;

/** The earliest and latest deadlines a buy sent now can use. */
export function deadlineBounds(chainNow: bigint): { min: bigint; max: bigint } {
  return {
    min: up(chainNow + MIN_MARKET_SECS + LANDING_MARGIN_SECS),
    max: down(chainNow + MAX_MARKET_SECS - LANDING_MARGIN_SECS),
  };
}

/** Snap any wanted deadline onto the grid, inside the bounds. */
export function clampDeadline(wanted: bigint, chainNow: bigint): bigint {
  const { min, max } = deadlineBounds(chainNow);
  const t = up(wanted);
  return t < min ? min : t > max ? max : t;
}

const PRESETS: { id: string; label: string; secs: bigint }[] = [
  { id: '15m', label: '15 min', secs: 15n * 60n },
  { id: '1h', label: '1 hour', secs: 3_600n },
  { id: '4h', label: '4 hours', secs: 4n * 3_600n },
  { id: '1d', label: '1 day', secs: 86_400n },
  { id: '3d', label: '3 days', secs: 3n * 86_400n },
  { id: '7d', label: '7 days', secs: 7n * 86_400n },
];

export function deadlineChoices(chainNow: bigint): DeadlineChoice[] {
  return PRESETS.map((p) => ({ id: p.id, label: p.label, deadline: clampDeadline(chainNow + p.secs, chainNow) }));
}

const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100];

/** The round price step nearest to (and not above) `x` dollars. */
export function niceStep(x: number): number {
  let best = STEPS[0];
  for (const s of STEPS) if (s <= x) best = s;
  return best;
}

/** Distances from spot in standard deviations of the move to the deadline. */
const SPREAD = [0.25, 0.5, 1, 1.5, 2.25];

/**
 * Levels above and below spot for a deadline `seconds` away: about a quarter, a half,
 * one, one and a half and two and a quarter standard deviations of the move, rounded
 * to round prices on the asset's tick. Closest first.
 */
export function ladderLevels(
  spot: bigint,
  exponent: number,
  sigmaBps: number,
  seconds: bigint,
  tick: bigint,
): { up: bigint[]; down: bigint[] } {
  const unit = 10 ** exponent;
  const s = Number(spot) * unit;
  const years = Math.max(Number(seconds), 60) / 31_536_000;
  const move = s * (sigmaBps / 10_000) * Math.sqrt(years);
  const step = Math.max(niceStep(move / 4), Number(tick) * unit);
  const toUnits = (dollars: number) => {
    const raw = BigInt(Math.round(dollars / unit));
    return (raw / tick) * tick;
  };
  const upLevels: bigint[] = [];
  const downLevels: bigint[] = [];
  for (const k of SPREAD) {
    const u = toUnits(Math.ceil((s + k * move) / step) * step);
    const d = toUnits(Math.floor((s - k * move) / step) * step);
    if (u > spot && !upLevels.includes(u)) upLevels.push(u);
    if (d < spot && d > 0n && !downLevels.includes(d)) downLevels.push(d);
  }
  return { up: upLevels, down: downLevels };
}

export type LadderRow = {
  level: bigint;
  direction: Direction;
  /** The market at this level and deadline, when someone has opened it. */
  market: { address: string; data: Market } | null;
  probability: bigint;
  yesPrice: bigint;
  noPrice: bigint;
  yesOffered: boolean;
  busy: boolean;
};

export function ladderRows(args: {
  spot: bigint;
  levels: bigint[];
  deadline: bigint;
  chainNow: bigint;
  sigmaBps: number;
  params: PoolParams;
  nav: bigint;
  markets: Map<string, { address: string; data: Market }>;
}): LadderRow[] {
  const seconds = args.deadline - args.chainNow;
  return args.levels.map((level) => {
    const direction = level > args.spot ? Direction.Up : Direction.Down;
    const market = args.markets.get(marketKeyId(level, args.deadline, direction)) ?? null;
    const yesShares = market?.data.yesShares ?? 0n;
    const busy = yesShares * 10_000n > BigInt(args.params.busyThresholdBps) * args.nav;
    const q = math.quote(args.spot, level, args.sigmaBps, seconds > 0n ? seconds : 0n, args.params, busy);
    return {
      level,
      direction,
      market,
      probability: q.probability,
      yesPrice: q.yesPrice,
      noPrice: q.noPrice,
      yesOffered: math.yesOffered(q, args.params),
      busy,
    };
  });
}
