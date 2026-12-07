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
// adds 8 points at 32 s and under 1 at five minutes. Sampled this way, the estimate also
// stays the same however often prices arrive.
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

export type FastUpState = { slow: VolatilityState; fast: VolatilityState };

/**
 * Rises fast, decays slow: the larger of the three-hour estimate and a thirty-minute one.
 *
 * The pool is short touch risk, so a volatility that lags a crash sells cover cheap in the
 * very hours it pays out most. Replaying October 2025 (scripts/pricing-study.ts) the live
 * estimator still read 130% at 21:00 UTC on Oct 10, an hour before the low; this one read
 * 202%. Against the live estimator with its margin raised to collect the same premiums, it
 * cut the worst day from -$5.43 to -$3.01 and the spread of daily results from $11.70 to
 * $10.31 on $1 sold per market: the same money, earned with less risk. Once a burst ends the
 * fast estimate falls back under the slow one, so the price of cover decays at the slow pace.
 * The cost is a richer price in calm hours (the max of a noisy estimate leans high), which
 * the 10% hysteresis in nextSigmaBps keeps from turning into jitter.
 */
export class FastUpVolatility {
  private constructor(
    private readonly slow: RealizedVolatility,
    private readonly fast: RealizedVolatility,
  ) {}

  static start(slowHalfLifeSecs: number, fastHalfLifeSecs: number, initialSigma: number): FastUpVolatility {
    return new FastUpVolatility(
      new RealizedVolatility(slowHalfLifeSecs, initialSigma),
      // A fast estimate must forget its start fast too: ten minutes of prior, not half an hour.
      new RealizedVolatility(fastHalfLifeSecs, initialSigma, { priorSecs: 600 }),
    );
  }

  observe(price: number, time: number): void {
    this.slow.observe(price, time);
    this.fast.observe(price, time);
  }

  /** Annualized volatility, as a fraction: whichever estimate is higher. */
  sigma(): number {
    return Math.max(this.slow.sigma(), this.fast.sigma());
  }

  /** Which estimate sets the value now, for the log. */
  leader(): 'slow' | 'fast' {
    return this.fast.sigma() > this.slow.sigma() ? 'fast' : 'slow';
  }

  /** Five-minute returns seen, counted by the slow estimate (both see the same prices). */
  get samples(): number {
    return this.slow.samples;
  }

  state(): FastUpState {
    return { slow: this.slow.state(), fast: this.fast.state() };
  }

  /**
   * Carries on from a saved state. A state from before this estimator (one plain
   * VolatilityState) keeps its slow estimate and starts the fast one from it.
   */
  static restore(state: unknown, slowHalfLifeSecs: number, fastHalfLifeSecs: number): FastUpVolatility | null {
    const s = state as Partial<FastUpState> & Partial<VolatilityState>;
    if (s && typeof s === 'object' && 'slow' in s && 'fast' in s) {
      const slow = RealizedVolatility.restore(s.slow as VolatilityState, slowHalfLifeSecs);
      const fast = RealizedVolatility.restore(s.fast as VolatilityState, fastHalfLifeSecs, { priorSecs: 600 });
      return slow && fast ? new FastUpVolatility(slow, fast) : null;
    }
    const slow = RealizedVolatility.restore(s as VolatilityState, slowHalfLifeSecs);
    if (!slow) return null;
    return new FastUpVolatility(slow, new RealizedVolatility(fastHalfLifeSecs, slow.sigma(), { priorSecs: 600 }));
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
