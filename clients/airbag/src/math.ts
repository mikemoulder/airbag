/**
 * A bit-exact TypeScript port of crates/airbag-math, the pricing the program runs on chain.
 *
 * Every real number is a bigint scaled by SCALE (10^12). BigInt division truncates toward
 * zero exactly like Rust's i128, and every operation below mirrors the Rust code line for
 * line, including its overflow checks. A quote shown in the browser is therefore the
 * quote the program will compute from the same Pyth price, to the last unit; the 500
 * golden vectors in crates/airbag-math/vectors.json enforce it (see math.test.ts).
 */

export type Fx = bigint;

export const SCALE: Fx = 1_000_000_000_000n;
export const ONE: Fx = SCALE;
const LN2: Fx = 693_147_180_560n;
const SQRT2: Fx = 1_414_213_562_373n;
export const SECONDS_PER_YEAR = 31_536_000n;
export const SECONDS_PER_DAY = 86_400n;
const BPS: Fx = 100_000_000n;

const I128_MAX = (1n << 127n) - 1n;
const I128_MIN = -(1n << 127n);
const U128_MAX = (1n << 128n) - 1n;
const U64_MAX = (1n << 64n) - 1n;

export class MathError extends Error {
  readonly kind: 'Domain' | 'Overflow';
  constructor(kind: 'Domain' | 'Overflow') {
    super(`airbag-math: ${kind}`);
    this.kind = kind;
  }
}

function checkedMul(a: bigint, b: bigint): bigint {
  const p = a * b;
  if (p > I128_MAX || p < I128_MIN) throw new MathError('Overflow');
  return p;
}

/** a * b, truncated toward zero. */
export function mul(a: Fx, b: Fx): Fx {
  return checkedMul(a, b) / SCALE;
}

/** a / b, truncated toward zero. */
export function div(a: Fx, b: Fx): Fx {
  if (b === 0n) throw new MathError('Domain');
  return checkedMul(a, SCALE) / b;
}

/** The ratio of two positive integers, such as two prices with the same exponent. */
export function ratio(numerator: bigint, denominator: bigint): Fx {
  if (numerator <= 0n || denominator <= 0n) throw new MathError('Domain');
  return (numerator * SCALE) / denominator;
}

/** Basis points as a fixed-point fraction (10_000 bps = 1.0). */
export function fromBps(bps: number): Fx {
  return BigInt(bps) * BPS;
}

/** Natural logarithm, for x > 0 (atanh series on a mantissa in [1/sqrt2, sqrt2]). */
export function ln(x: Fx): Fx {
  if (x <= 0n) throw new MathError('Domain');
  let m = x;
  let k = 0n;
  while (m >= 2n * ONE) {
    m >>= 1n;
    k += 1n;
  }
  while (m < ONE) {
    m <<= 1n;
    k -= 1n;
  }
  if (m > SQRT2) {
    m >>= 1n;
    k += 1n;
  }
  const z = div(m - ONE, m + ONE);
  const z2 = mul(z, z);
  let term = z;
  let sum = z;
  for (let n = 3n; n <= 31n; n += 2n) {
    term = mul(term, z2);
    if (term === 0n) break;
    sum += term / n;
  }
  return k * LN2 + 2n * sum;
}

/** e^x; 0 below x = -41 (range reduction by ln 2, Taylor series, shift). */
export function exp(x: Fx): Fx {
  if (x < -41n * ONE) return 0n;
  if (x > 40n * ONE) throw new MathError('Overflow');
  const k = x >= 0n ? (x + LN2 / 2n) / LN2 : (x - LN2 / 2n) / LN2;
  const r = x - k * LN2;
  let sum = ONE;
  let term = ONE;
  for (let n = 1n; n <= 24n; n += 1n) {
    term = mul(term, r) / n;
    if (term === 0n) break;
    sum += term;
  }
  if (k >= 0n) return sum << k;
  if (-k >= 127n) return 0n;
  return sum >> -k;
}

/** floor(sqrt(n)) by Newton's method from a power of two above the root. */
function isqrt(n: bigint): bigint {
  const bits = BigInt(n.toString(2).length);
  let x = 1n << ((bits + 1n) / 2n);
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}

/** Square root in fixed point, for x >= 0. */
export function sqrt(x: Fx): Fx {
  if (x < 0n) throw new MathError('Domain');
  if (x === 0n) return 0n;
  const n = x * SCALE;
  if (n > U128_MAX) throw new MathError('Overflow');
  return isqrt(n);
}

const HART_P: readonly Fx[] = [
  35_262_496_600n,
  700_383_064_444n,
  6_373_962_203_532n,
  33_912_866_078_383n,
  112_079_291_497_871n,
  221_213_596_169_931n,
  220_206_867_912_376n,
];
const HART_Q: readonly Fx[] = [
  88_388_347_648n,
  1_755_667_163_183n,
  16_064_177_579_207n,
  86_780_732_202_946n,
  296_564_248_779_674n,
  637_333_633_378_831n,
  793_826_512_519_948n,
  440_413_735_824_752n,
];
const HART_CUTOFF: Fx = 7_071_067_811_865n;

/** Standard normal CDF, Hart's rational approximation of the tail. */
export function normCdf(x: Fx): Fx {
  const xa = x < 0n ? -x : x;
  let tail = 0n;
  if (xa < HART_CUTOFF) {
    const gauss = exp(-(mul(xa, xa) / 2n));
    let p = HART_P[0];
    for (const c of HART_P.slice(1)) p = mul(p, xa) + c;
    let q = HART_Q[0];
    for (const c of HART_Q.slice(1)) q = mul(q, xa) + c;
    tail = div(mul(gauss, p), q);
  }
  return x > 0n ? ONE - tail : tail;
}

export type Direction = 'up' | 'down';

/** The direction from `spot` to `level`, or null when they are equal. */
export function directionBetween(spot: bigint, level: bigint): Direction | null {
  if (level > spot) return 'up';
  if (level < spot) return 'down';
  return null;
}

/** Whether `price` is at or past `level` in `direction`. */
export function isTouched(direction: Direction, price: bigint, level: bigint): boolean {
  return direction === 'up' ? price >= level : price <= level;
}

/** Probability that the price, now at `spot`, touches `level` within `seconds`. */
export function touchProbability(spot: bigint, level: bigint, sigmaBps: number, seconds: bigint): Fx {
  const direction = directionBetween(spot, level);
  if (direction === null) return ONE;
  const sOverH = ratio(spot, level);
  if (seconds <= 0n || sigmaBps === 0) return 0n;
  const lnRatio = ln(sOverH);
  const b = lnRatio < 0n ? -lnRatio : lnRatio;
  const scaled = seconds * SCALE * SCALE;
  if (scaled > U128_MAX) throw new MathError('Overflow');
  const sqrtYears = isqrt(scaled / SECONDS_PER_YEAR);
  const v = mul(fromBps(sigmaBps), sqrtYears);
  if (v === 0n) return 0n;
  const halfVar = mul(v, v) / 2n;
  const [near, far] =
    direction === 'up'
      ? [div(-b - halfVar, v), div(-b + halfVar, v)]
      : [div(-b + halfVar, v), div(-b - halfVar, v)];
  const p = normCdf(near) + mul(sOverH, normCdf(far));
  return p < 0n ? 0n : p > ONE ? ONE : p;
}

export type PricingParams = {
  yesMarginBps: number;
  busyMarginBps: number;
  noFactorBps: number;
  minYesBpsPerDay: number;
  maxYesPriceBps: number;
  minNoPriceBps: number;
};

export const PRICING_DEFAULT: PricingParams = {
  yesMarginBps: 11_000,
  busyMarginBps: 12_500,
  noFactorBps: 9_000,
  minYesBpsPerDay: 5,
  maxYesPriceBps: 9_900,
  minNoPriceBps: 100,
};

export type Quote = { probability: Fx; yesPrice: Fx; noPrice: Fx };

const max = (a: bigint, b: bigint) => (a > b ? a : b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** Yes and No prices per share around the model probability. */
export function quote(
  spot: bigint,
  level: bigint,
  sigmaBps: number,
  seconds: bigint,
  params: PricingParams,
  busy: boolean,
): Quote {
  const probability = touchProbability(spot, level, sigmaBps, seconds);
  const margin = BigInt(busy ? params.busyMarginBps : params.yesMarginBps);
  const byModel = (probability * margin) / 10_000n;
  const days = ((seconds > 0n ? seconds : 0n) * SCALE) / SECONDS_PER_DAY;
  const floor = (days * BigInt(params.minYesBpsPerDay)) / 10_000n;
  const yesPrice = min(max(byModel, floor), fromBps(params.maxYesPriceBps));
  const noPrice = max(ONE - (probability * BigInt(params.noFactorBps)) / 10_000n, fromBps(params.minNoPriceBps));
  return { probability, yesPrice, noPrice };
}

/** Whether the program sells Yes at this quote (it does not when the cap binds). */
export function yesOffered(q: Quote, params: PricingParams): boolean {
  return q.yesPrice < fromBps(params.maxYesPriceBps);
}

/** What `shares` cost at `price`, rounded up in the pool's favour. */
export function costOf(shares: bigint, price: Fx): bigint {
  if (price < 0n) throw new MathError('Domain');
  const n = checkedMul(shares, price);
  const cost = (n + SCALE - 1n) / SCALE;
  if (cost > U64_MAX) throw new MathError('Overflow');
  return cost;
}

/** The model value of a payout of `shares` with `probability`, rounded up. */
export function expectedPayout(shares: bigint, probability: Fx): bigint {
  return costOf(shares, probability < 0n ? 0n : probability > ONE ? ONE : probability);
}

/** Fixed point to a JavaScript number, for display only. */
export function toNumber(x: Fx): number {
  return Number(x) / Number(SCALE);
}
