//! Fixed-point pricing for Airbag touch markets.
//!
//! Every real number is an [`Fx`]: an `i128` scaled by [`SCALE`] (10^12), so 1.0 is
//! `1_000_000_000_000`. Only integer operations are used, and division truncates toward
//! zero (as in Rust and JavaScript `BigInt`). The on-chain program, the backtest and the
//! browser all run these exact operations, so a quote is identical everywhere and the
//! program can enforce the price a user was shown.
//!
//! The model: a market asks whether the price touches `level` before a deadline. Under a
//! driftless geometric Brownian motion with annual volatility sigma, the reflection
//! principle gives the first-passage probability in closed form (see
//! [`touch_probability`]). Yes and No prices are set around that probability with the
//! pool's margins (see [`quote`]).
#![no_std]
#![forbid(unsafe_code)]

/// A real number scaled by [`SCALE`].
pub type Fx = i128;

/// 10^12: one in fixed point.
pub const SCALE: Fx = 1_000_000_000_000;
/// 1.0 in fixed point.
pub const ONE: Fx = SCALE;

/// ln 2, rounded to 12 decimals.
const LN2: Fx = 693_147_180_560;
/// sqrt 2, rounded to 12 decimals.
const SQRT2: Fx = 1_414_213_562_373;
/// 365 days, the convention for annualised volatility.
pub const SECONDS_PER_YEAR: i128 = 31_536_000;
/// One day in seconds.
pub const SECONDS_PER_DAY: i128 = 86_400;
/// One basis point in fixed point.
const BPS: Fx = 100_000_000;

/// Why a calculation could not produce a number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MathError {
    /// An input was outside the function's domain, such as ln of a non-positive number.
    Domain,
    /// An intermediate value did not fit in 128 bits.
    Overflow,
}

/// Result type for every fallible function here.
pub type MathResult<T> = Result<T, MathError>;

/// a * b, truncated toward zero.
#[inline]
pub fn mul(a: Fx, b: Fx) -> MathResult<Fx> {
    a.checked_mul(b).map(|p| p / SCALE).ok_or(MathError::Overflow)
}

/// a / b, truncated toward zero.
#[inline]
pub fn div(a: Fx, b: Fx) -> MathResult<Fx> {
    if b == 0 {
        return Err(MathError::Domain);
    }
    a.checked_mul(SCALE).map(|n| n / b).ok_or(MathError::Overflow)
}

/// The ratio of two positive integers (for example two prices with the same exponent).
#[inline]
pub fn ratio(numerator: i64, denominator: i64) -> MathResult<Fx> {
    if numerator <= 0 || denominator <= 0 {
        return Err(MathError::Domain);
    }
    Ok(numerator as i128 * SCALE / denominator as i128)
}

/// Basis points as a fixed-point fraction (10_000 bps = 1.0).
#[inline]
pub const fn from_bps(bps: u32) -> Fx {
    bps as i128 * BPS
}

/// Natural logarithm, for x > 0.
///
/// Writes x = m * 2^k with m in [1/sqrt2, sqrt2], then ln m = 2 atanh(z) with
/// z = (m - 1)/(m + 1), |z| <= 0.172, summed until the terms vanish at 10^-12.
pub fn ln(x: Fx) -> MathResult<Fx> {
    if x <= 0 {
        return Err(MathError::Domain);
    }
    let mut m = x;
    let mut k: i128 = 0;
    while m >= 2 * ONE {
        m >>= 1;
        k += 1;
    }
    while m < ONE {
        m <<= 1;
        k -= 1;
    }
    if m > SQRT2 {
        m >>= 1;
        k += 1;
    }
    let z = div(m - ONE, m + ONE)?;
    let z2 = mul(z, z)?;
    let mut term = z;
    let mut sum = z;
    let mut n: i128 = 3;
    while n <= 31 {
        term = mul(term, z2)?;
        if term == 0 {
            break;
        }
        sum += term / n;
        n += 2;
    }
    Ok(k * LN2 + 2 * sum)
}

/// e^x. Returns 0 below x = -41, where e^x is under 10^-17.
///
/// Writes x = k ln2 + r with |r| <= ln2 / 2, sums the Taylor series of e^r, then shifts
/// by k.
pub fn exp(x: Fx) -> MathResult<Fx> {
    if x < -41 * ONE {
        return Ok(0);
    }
    if x > 40 * ONE {
        return Err(MathError::Overflow);
    }
    let k = if x >= 0 { (x + LN2 / 2) / LN2 } else { (x - LN2 / 2) / LN2 };
    let r = x - k * LN2;
    let mut sum = ONE;
    let mut term = ONE;
    let mut n: i128 = 1;
    while n <= 24 {
        term = mul(term, r)? / n;
        if term == 0 {
            break;
        }
        sum += term;
        n += 1;
    }
    Ok(if k >= 0 {
        sum << (k as u32)
    } else if -k >= 127 {
        0
    } else {
        sum >> ((-k) as u32)
    })
}

/// Square root, for x >= 0. Exact floor of the true root in fixed point.
pub fn sqrt(x: Fx) -> MathResult<Fx> {
    if x < 0 {
        return Err(MathError::Domain);
    }
    if x == 0 {
        return Ok(0);
    }
    let n = (x as u128).checked_mul(SCALE as u128).ok_or(MathError::Overflow)?;
    Ok(isqrt(n) as i128)
}

/// floor(sqrt(n)) by Newton's method from a power of two above the root.
fn isqrt(n: u128) -> u128 {
    let bits = 128 - n.leading_zeros();
    let mut x: u128 = 1 << ((bits + 1) / 2);
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y;
    }
}

/// Hart's rational approximation of the normal tail (as published by West, 2005):
/// N(-|x|) = e^(-x^2/2) P(|x|) / Q(|x|) for |x| < 7.07. Coefficients rounded to 10^-12.
const HART_P: [Fx; 7] = [
    35_262_496_600,
    700_383_064_444,
    6_373_962_203_532,
    33_912_866_078_383,
    112_079_291_497_871,
    221_213_596_169_931,
    220_206_867_912_376,
];
const HART_Q: [Fx; 8] = [
    88_388_347_648,
    1_755_667_163_183,
    16_064_177_579_207,
    86_780_732_202_946,
    296_564_248_779_674,
    637_333_633_378_831,
    793_826_512_519_948,
    440_413_735_824_752,
];
/// 5 sqrt 2. Beyond it the tail is under 8e-13, below this crate's resolution.
const HART_CUTOFF: Fx = 7_071_067_811_865;

/// Standard normal cumulative distribution function N(x).
pub fn norm_cdf(x: Fx) -> MathResult<Fx> {
    let xa = x.abs();
    let tail = if xa >= HART_CUTOFF {
        0
    } else {
        let gauss = exp(-(mul(xa, xa)? / 2))?;
        let mut p = HART_P[0];
        for c in &HART_P[1..] {
            p = mul(p, xa)? + c;
        }
        let mut q = HART_Q[0];
        for c in &HART_Q[1..] {
            q = mul(q, xa)? + c;
        }
        div(mul(gauss, p)?, q)?
    };
    Ok(if x > 0 { ONE - tail } else { tail })
}

/// Which way the price must move to touch the level.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    /// The level is above the current price.
    Up,
    /// The level is below the current price.
    Down,
}

impl Direction {
    /// The direction from `spot` to `level`, or `None` when they are equal.
    pub fn between(spot: i64, level: i64) -> Option<Self> {
        match level.cmp(&spot) {
            core::cmp::Ordering::Greater => Some(Direction::Up),
            core::cmp::Ordering::Less => Some(Direction::Down),
            core::cmp::Ordering::Equal => None,
        }
    }

    /// Whether `price` is at or past `level` in this direction.
    pub fn is_touched(self, price: i64, level: i64) -> bool {
        match self {
            Direction::Up => price >= level,
            Direction::Down => price <= level,
        }
    }
}

/// Probability that the price, now at `spot`, touches `level` within `seconds`.
///
/// `spot` and `level` are positive integers in the same units (a Pyth price and a level
/// with the same exponent). `sigma_bps` is annualised volatility (7_500 = 75%).
///
/// With b = |ln(S/H)|, v = sigma sqrt(T) and a driftless GBM (the price is a martingale):
///
/// ```text
/// up   (H > S):  P = N((-b - v^2/2) / v) + (S/H) N((-b + v^2/2) / v)
/// down (H < S):  P = N((-b + v^2/2) / v) + (S/H) N((-b - v^2/2) / v)
/// ```
///
/// An up-touch can never exceed S/H: a martingale reaches H with probability at most S/H.
pub fn touch_probability(spot: i64, level: i64, sigma_bps: u32, seconds: i64) -> MathResult<Fx> {
    let direction = match Direction::between(spot, level) {
        Some(d) => d,
        None => return Ok(ONE),
    };
    let s_over_h = ratio(spot, level)?;
    if seconds <= 0 || sigma_bps == 0 {
        return Ok(0);
    }
    let b = ln(s_over_h)?.abs();
    // sqrt(T in years) straight from the integer seconds, so a one-minute deadline keeps
    // full precision instead of rooting an already-rounded fraction of a year.
    let sqrt_years = isqrt(
        (seconds as u128)
            .checked_mul(SCALE as u128 * SCALE as u128)
            .ok_or(MathError::Overflow)?
            / SECONDS_PER_YEAR as u128,
    ) as i128;
    let v = mul(from_bps(sigma_bps), sqrt_years)?;
    if v == 0 {
        return Ok(0);
    }
    let half_var = mul(v, v)? / 2;
    let (near, far) = match direction {
        Direction::Up => (div(-b - half_var, v)?, div(-b + half_var, v)?),
        Direction::Down => (div(-b + half_var, v)?, div(-b - half_var, v)?),
    };
    let p = norm_cdf(near)? + mul(s_over_h, norm_cdf(far)?)?;
    Ok(p.clamp(0, ONE))
}

/// The pool's pricing settings. All values in basis points.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PricingParams {
    /// Yes price as a multiple of the probability (11_000 = 1.10x).
    pub yes_margin_bps: u32,
    /// Yes multiple at busy levels, where the pool already holds a lot of risk.
    pub busy_margin_bps: u32,
    /// No price is 1 - probability x this factor (9_000 = 0.90).
    pub no_factor_bps: u32,
    /// Minimum Yes price per day of cover (5 = 0.05% of the payout per day).
    pub min_yes_bps_per_day: u32,
    /// Highest Yes price offered (9_900 = 99 cents).
    pub max_yes_price_bps: u32,
    /// Lowest No price offered (100 = 1 cent).
    pub min_no_price_bps: u32,
}

impl PricingParams {
    /// The launch settings from the Airbag spec.
    pub const DEFAULT: Self = Self {
        yes_margin_bps: 11_000,
        busy_margin_bps: 12_500,
        no_factor_bps: 9_000,
        min_yes_bps_per_day: 5,
        max_yes_price_bps: 9_900,
        min_no_price_bps: 100,
    };
}

/// Prices per share (a share pays 1.0 if it wins), with the probability behind them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quote {
    /// Model probability of a touch before the deadline.
    pub probability: Fx,
    /// Price of one Yes share.
    pub yes_price: Fx,
    /// Price of one No share.
    pub no_price: Fx,
}

/// Yes and No prices for a market, from the model probability and the pool's margins.
///
/// Yes = max(margin x P, minimum per day), capped at the maximum Yes price.
/// No = 1 - factor x P, floored at the minimum No price. With margin >= 1 and
/// factor <= 1, Yes + No >= 1: buying both sides never beats the pool.
pub fn quote(
    spot: i64,
    level: i64,
    sigma_bps: u32,
    seconds: i64,
    params: &PricingParams,
    busy: bool,
) -> MathResult<Quote> {
    let probability = touch_probability(spot, level, sigma_bps, seconds)?;
    let margin = if busy { params.busy_margin_bps } else { params.yes_margin_bps };
    let by_model = probability * margin as i128 / 10_000;
    let days = seconds.max(0) as i128 * SCALE / SECONDS_PER_DAY;
    let floor = days * params.min_yes_bps_per_day as i128 / 10_000;
    let yes_price = by_model.max(floor).min(from_bps(params.max_yes_price_bps));
    let no_price =
        (ONE - probability * params.no_factor_bps as i128 / 10_000).max(from_bps(params.min_no_price_bps));
    Ok(Quote { probability, yes_price, no_price })
}

/// What `shares` cost at `price`, rounded up so rounding always favours the pool.
///
/// Shares and the result are in the same base units: a share pays one unit if it wins.
pub fn cost_of(shares: u64, price: Fx) -> MathResult<u64> {
    if price < 0 {
        return Err(MathError::Domain);
    }
    let n = (shares as i128).checked_mul(price).ok_or(MathError::Overflow)?;
    u64::try_from((n + SCALE - 1) / SCALE).map_err(|_| MathError::Overflow)
}

/// The model value of a payout of `shares` that happens with `probability`, rounded up.
///
/// The pool marks open positions at this value when they are sold, so its net asset
/// value counts expected payouts rather than premiums alone.
pub fn expected_payout(shares: u64, probability: Fx) -> MathResult<u64> {
    cost_of(shares, probability.clamp(0, ONE))
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn exact_points() {
        assert_eq!(ln(ONE), Ok(0));
        assert_eq!(exp(0), Ok(ONE));
        assert_eq!(sqrt(4 * ONE), Ok(2 * ONE));
        assert_eq!(norm_cdf(0), Ok(ONE / 2));
        assert_eq!(cost_of(1_000_000, ONE / 2), Ok(500_000));
        assert_eq!(cost_of(3, ONE / 3), Ok(1));
    }

    #[test]
    fn domain_errors() {
        assert_eq!(ln(0), Err(MathError::Domain));
        assert_eq!(sqrt(-1), Err(MathError::Domain));
        assert_eq!(div(ONE, 0), Err(MathError::Domain));
        assert_eq!(ratio(0, 5), Err(MathError::Domain));
        assert_eq!(exp(41 * ONE), Err(MathError::Overflow));
    }

    #[test]
    fn touch_edges() {
        // At the level already: certain. No time or no volatility: impossible.
        assert_eq!(touch_probability(100, 100, 7_500, 3_600), Ok(ONE));
        assert_eq!(touch_probability(100, 110, 7_500, 0), Ok(0));
        assert_eq!(touch_probability(100, 110, 0, 3_600), Ok(0));
    }
}
