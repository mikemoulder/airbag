// Protect's rules for turning a Phoenix liquidation price into an Airbag market. Pure, so
// they are tested without a chain or a network (cover.test.ts).

export type PerpSide = 'long' | 'short';

/**
 * A Phoenix price in ticks, in Pyth units (exponent -8). Phoenix: USD = ticks * tickSize *
 * 10^(baseLotsDecimals - 6), since a quote lot is 10^-6 USDC. Times 10^8 that is
 * ticks * tickSize * 10^(baseLotsDecimals + 2), exact in integers.
 */
export function ticksToLevel(ticks: bigint, tickSize: bigint, baseLotsDecimals: number): bigint {
  const shift = baseLotsDecimals + 2;
  return shift >= 0 ? ticks * tickSize * 10n ** BigInt(shift) : (ticks * tickSize) / 10n ** BigInt(-shift);
}

/** A long is liquidated when SOL falls, a short when it rises. */
export function coverDirection(side: PerpSide): 'up' | 'down' {
  return side === 'long' ? 'down' : 'up';
}

/**
 * The Airbag level covering a liquidation price, on the level grid and rounded toward the
 * current price, so the touch comes no later than the liquidation: up for a long (it pays
 * on the way down, at or before the liquidation price), down for a short.
 */
export function coverLevel(liquidation: bigint, side: PerpSide, tick: bigint): bigint {
  if (tick <= 0n || liquidation <= 0n) throw new RangeError('liquidation price and tick must be positive');
  return side === 'long' ? ((liquidation + tick - 1n) / tick) * tick : (liquidation / tick) * tick;
}

/**
 * The largest amount in [lo, hi], in multiples of `step`, that `fits` accepts, or 0n when
 * not even `lo` fits. `fits` must hold up to some amount and fail above it, as the pool's
 * per-market loss cap does for a Yes buy: each extra dollar of Yes adds more possible
 * payout than premium.
 */
export function largestFitting(lo: bigint, hi: bigint, step: bigint, fits: (amount: bigint) => boolean): bigint {
  if (step <= 0n) throw new RangeError('step must be positive');
  let a = (lo + step - 1n) / step;
  let b = hi / step;
  if (b < a || !fits(a * step)) return 0n;
  while (a < b) {
    const mid = (a + b + 1n) / 2n;
    if (fits(mid * step)) a = mid;
    else b = mid - 1n;
  }
  return a * step;
}
