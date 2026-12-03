// The pool prices every touch with one volatility per asset, and the keeper (the pool's
// risk authority) keeps it current from the prices it watches. The estimator is an
// exponentially weighted variance of log returns per second, weighted by elapsed time,
// so irregular Pyth update gaps count for what they are. The program bounds the result
// to the admin's band; this side adds hysteresis so the price of cover does not jitter.

export const SECONDS_PER_YEAR = 31_536_000;

export class RealizedVolatility {
  private variancePerSec: number;
  private last: { price: number; time: number } | null = null;
  samples = 0;

  /**
   * @param halfLifeSecs how fast old returns fade (3_600: an hour-old return counts half)
   * @param initialSigma annualized volatility to start from, such as the on-chain value
   * @param maxGapSecs a gap longer than this restarts the return chain instead of
   *   treating a stale jump as one return
   */
  constructor(
    private readonly halfLifeSecs: number,
    initialSigma: number,
    private readonly maxGapSecs = 300,
  ) {
    this.variancePerSec = (initialSigma * initialSigma) / SECONDS_PER_YEAR;
  }

  observe(price: number, time: number): void {
    if (!(price > 0)) return;
    const last = this.last;
    if (last && time <= last.time) return;
    this.last = { price, time };
    if (!last || time - last.time > this.maxGapSecs) return;
    const dt = time - last.time;
    const r = Math.log(price / last.price);
    const keep = Math.pow(0.5, dt / this.halfLifeSecs);
    this.variancePerSec = keep * this.variancePerSec + (1 - keep) * ((r * r) / dt);
    this.samples += 1;
  }

  /** Annualized volatility, as a fraction (0.75 = 75%). */
  sigma(): number {
    return Math.sqrt(this.variancePerSec * SECONDS_PER_YEAR);
  }
}

export type VolatilityPolicy = {
  minSamples: number;
  minIntervalSecs: number;
  /** Relative change needed before a new value is sent (0.1 = 10%). */
  minChange: number;
};

export const DEFAULT_POLICY: VolatilityPolicy = { minSamples: 30, minIntervalSecs: 600, minChange: 0.1 };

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
