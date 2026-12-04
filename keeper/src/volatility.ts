// The pool prices every touch with one volatility per asset, and the keeper (the pool's
// risk authority) keeps it current from the prices it watches.
//
// Returns span at least five minutes; the prices in between are skipped. A published
// price is the true price plus a little noise, and that noise adds the same amount to
// every squared return however short the return is, so short returns read high. This
// keeper's own log of SOL on devnet (677 prices, Dec 3 23:10 to Dec 4 05:10 UTC, in
// fixtures/; `npm run measure:vol` prints all of this) shows it: 91.2% annualized from
// 32 s returns, 88.4% from 128 s, 85.2% from 255 s and 82.3% from 17 minutes. Fitting
// sigma^2 + 2 * noise^2 / dt to those gives 83.8% and a noise of 0.027% per price, which
// adds 8 points at 32 s and under 1 at five minutes. Sampled
// this way, the estimate does not depend on how often prices arrive (every 32 s from the
// devnet account, several times a second from Hermes).
//
// The variance is time-weighted, sum(w * r^2) / sum(w * dt), every weight halving per
// half-life of observed time. The starting value enters as a prior worth half an hour of
// returns, so how fast a wrong start fades does not depend on the half-life. A plain
// EWMA ties the two together: its starting value weighs as much as a whole window of
// data (4.3 hours of returns at a 3-hour half-life). Prices whose confidence the program
// would refuse for settlement are not used. The state survives a restart. The program
// bounds the result to the admin's band; nextSigmaBps adds hysteresis so the price of
// cover does not jitter.

export const SECONDS_PER_YEAR = 31_536_000;

export type VolatilityOptions = {
  /** How much data the starting value is worth, in seconds of returns (1_800: half an hour). */
  priorSecs?: number;
  /** The shortest span a return covers; prices in between are skipped. */
  minReturnSecs?: number;
  /** A span longer than this restarts the chain instead of counting a stale jump as one return. */
  maxGapSecs?: number;
};

export type VolatilityState = {
  /** sum(w * r^2), r the log return */
  weightedSquares: number;
  /** sum(w * dt), in seconds */
  weightedSecs: number;
  samples: number;
  anchor: { price: number; time: number } | null;
  lastTime: number | null;
};

export class RealizedVolatility {
  private weightedSquares: number;
  private weightedSecs: number;
  private anchor: { price: number; time: number } | null = null;
  private lastTime: number | null = null;
  private readonly minReturnSecs: number;
  private readonly maxGapSecs: number;
  samples = 0;

  /**
   * @param halfLifeSecs how fast old returns fade, in observed time (10_800: a return
   *   three hours back counts half)
   * @param initialSigma annualized volatility to start from: a measured seed or the
   *   on-chain value
   */
  constructor(
    private readonly halfLifeSecs: number,
    initialSigma: number,
    { priorSecs = 1_800, minReturnSecs = 300, maxGapSecs = 900 }: VolatilityOptions = {},
  ) {
    this.weightedSecs = priorSecs;
    this.weightedSquares = ((initialSigma * initialSigma) / SECONDS_PER_YEAR) * priorSecs;
    this.minReturnSecs = minReturnSecs;
    this.maxGapSecs = maxGapSecs;
  }

  observe(price: number, time: number): void {
    if (!(price > 0) || !Number.isFinite(time) || (this.lastTime !== null && time <= this.lastTime)) return;
    this.lastTime = time;
    const a = this.anchor;
    if (!a || time - a.time > this.maxGapSecs) {
      this.anchor = { price, time };
      return;
    }
    const dt = time - a.time;
    if (dt < this.minReturnSecs) return;
    const r = Math.log(price / a.price);
    const keep = Math.pow(0.5, dt / this.halfLifeSecs);
    this.weightedSquares = keep * this.weightedSquares + r * r;
    this.weightedSecs = keep * this.weightedSecs + dt;
    this.samples += 1;
    this.anchor = { price, time };
  }

  /** Annualized volatility, as a fraction (0.75 = 75%). */
  sigma(): number {
    return Math.sqrt((this.weightedSquares / this.weightedSecs) * SECONDS_PER_YEAR);
  }

  state(): VolatilityState {
    return {
      weightedSquares: this.weightedSquares,
      weightedSecs: this.weightedSecs,
      samples: this.samples,
      anchor: this.anchor,
      lastTime: this.lastTime,
    };
  }

  /**
   * An estimator that carries on from a saved state, or null for a state that does not
   * parse. A stale anchor restarts the chain on the next price.
   */
  static restore(state: VolatilityState, halfLifeSecs: number, options: VolatilityOptions = {}): RealizedVolatility | null {
    const ok =
      Number.isFinite(state?.weightedSquares) &&
      state.weightedSquares >= 0 &&
      Number.isFinite(state.weightedSecs) &&
      state.weightedSecs > 0 &&
      Number.isInteger(state.samples) &&
      state.samples >= 0;
    if (!ok) return null;
    const v = new RealizedVolatility(halfLifeSecs, 0, options);
    v.weightedSquares = state.weightedSquares;
    v.weightedSecs = state.weightedSecs;
    v.samples = state.samples;
    v.anchor = state.anchor && state.anchor.price > 0 && Number.isFinite(state.anchor.time) ? state.anchor : null;
    v.lastTime = Number.isFinite(state.lastTime) ? state.lastTime : null;
    return v;
  }
}

/**
 * The price in dollars when the program would accept its confidence for settlement
 * (pyth.rs check_for_asset), else null: a print Pyth itself is unsure of moves nothing.
 */
export function usablePrice(p: { price: bigint; conf: bigint; exponent: number }, maxConfBps: number): number | null {
  if (p.price <= 0n || p.conf * 10_000n > p.price * BigInt(maxConfBps)) return null;
  return Number(p.price) * 10 ** p.exponent;
}

export type VolatilityPolicy = {
  /** Five-minute returns seen before the first value is sent (12: an hour). */
  minSamples: number;
  minIntervalSecs: number;
  /** Relative change needed before a new value is sent (0.1 = 10%). */
  minChange: number;
};

export const DEFAULT_POLICY: VolatilityPolicy = { minSamples: 12, minIntervalSecs: 600, minChange: 0.1 };

/** The value to set on chain now, in bps inside the asset's bounds, or null to leave it. */
export function nextSigmaBps(
  estimate: number,
  samples: number,
  asset: { sigmaBps: number; minSigmaBps: number; maxSigmaBps: number; sigmaUpdatedAt: bigint },
  now: bigint,
  policy: VolatilityPolicy = DEFAULT_POLICY,
): number | null {
  if (samples < policy.minSamples || !Number.isFinite(estimate)) return null;
  if (now - asset.sigmaUpdatedAt < BigInt(policy.minIntervalSecs)) return null;
  const bps = Math.min(asset.maxSigmaBps, Math.max(asset.minSigmaBps, Math.round(estimate * 10_000)));
  if (Math.abs(bps - asset.sigmaBps) < asset.sigmaBps * policy.minChange) return null;
  return bps;
}
