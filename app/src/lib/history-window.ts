// The price-history window of a finished market (api/sol-history): a fixed span of the past
// instead of the hours before now.

/** Coinbase's candle sizes, smallest first. */
const GRANULARITIES = [60, 300, 900, 3_600, 21_600] as const;
const MAX_WINDOW_SECS = 30 * 86_400;

/**
 * A fixed window, for a market that has finished: from and to in unix seconds. The smallest
 * candle that fits the window in Coinbase's 300 candles. Null for anything malformed.
 */
export function windowQuery(from: string | null, to: string | null, nowSecs: number) {
  if (from === null || to === null || !/^\d{9,11}$/.test(from) || !/^\d{9,11}$/.test(to)) return null;
  const start = Number(from);
  const end = Math.min(Number(to), nowSecs);
  if (!(end > start) || end - start > MAX_WINDOW_SECS) return null;
  const granularity = GRANULARITIES.find((g) => (end - start) / g <= 300) ?? GRANULARITIES[GRANULARITIES.length - 1];
  return { start, end, granularity };
}
