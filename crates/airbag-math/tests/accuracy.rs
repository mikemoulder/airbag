//! Differential and property tests: the fixed-point code against f64 references.
//!
//! Inputs come from a seeded generator, so a failure reproduces exactly.

use airbag_math::*;

const F: f64 = SCALE as f64;

fn to_f(x: Fx) -> f64 {
    x as f64 / F
}

fn to_fx(x: f64) -> Fx {
    (x * F).round() as Fx
}

/// SplitMix64: small, seedable, good enough to spread test inputs.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in [0, 1).
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.unit()
    }
    /// Log-uniform in [lo, hi].
    fn log_range(&mut self, lo: f64, hi: f64) -> f64 {
        (lo.ln() + (hi.ln() - lo.ln()) * self.unit()).exp()
    }
}

/// N(x) in f64 through libm's erfc, accurate to about one ulp.
fn norm_cdf_ref(x: f64) -> f64 {
    0.5 * libm::erfc(-x / std::f64::consts::SQRT_2)
}

/// The reflection-principle touch probability in f64.
fn touch_ref(spot: f64, level: f64, sigma: f64, seconds: f64) -> f64 {
    let v = sigma * (seconds / 31_536_000.0).sqrt();
    let half = v * v / 2.0;
    let r = spot / level;
    let b = r.ln().abs();
    let p = if level > spot {
        norm_cdf_ref((-b - half) / v) + r * norm_cdf_ref((-b + half) / v)
    } else {
        norm_cdf_ref((-b + half) / v) + r * norm_cdf_ref((-b - half) / v)
    };
    p.clamp(0.0, 1.0)
}

#[test]
fn ln_matches_f64() {
    let mut rng = Rng(1);
    let mut worst = 0f64;
    for _ in 0..200_000 {
        let x = rng.log_range(1e-6, 1e6);
        let xf = to_fx(x);
        let got = to_f(ln(xf).unwrap());
        let want = (xf as f64 / F).ln();
        worst = worst.max((got - want).abs());
    }
    println!("ln: worst absolute error {worst:e}");
    assert!(worst < 1e-10, "ln error {worst:e}");
}

#[test]
fn exp_matches_f64() {
    let mut rng = Rng(2);
    let mut worst = 0f64;
    for _ in 0..200_000 {
        let x = rng.range(-30.0, 10.0);
        let xf = to_fx(x);
        let got = to_f(exp(xf).unwrap());
        let want = (xf as f64 / F).exp();
        // Relative where the value is large, absolute near the 1e-12 resolution.
        let err = (got - want).abs() / want.max(1.0);
        worst = worst.max(err);
    }
    println!("exp: worst error {worst:e}");
    assert!(worst < 1e-10, "exp error {worst:e}");
}

#[test]
fn sqrt_is_floor_of_true_root() {
    let mut rng = Rng(3);
    for _ in 0..200_000 {
        let x = to_fx(rng.log_range(1e-9, 1e9));
        let r = sqrt(x).unwrap() as u128;
        let n = x as u128 * SCALE as u128;
        assert!(r * r <= n && (r + 1) * (r + 1) > n, "sqrt({x}) = {r}");
    }
}

#[test]
fn norm_cdf_matches_erfc() {
    let mut rng = Rng(4);
    let mut worst = 0f64;
    let mut at = 0f64;
    for _ in 0..400_000 {
        let x = rng.range(-9.0, 9.0);
        let xf = to_fx(x);
        let got = to_f(norm_cdf(xf).unwrap());
        let want = norm_cdf_ref(xf as f64 / F);
        let err = (got - want).abs();
        if err > worst {
            worst = err;
            at = x;
        }
    }
    println!("norm_cdf: worst absolute error {worst:e} at x = {at}");
    assert!(worst < 1e-11, "norm_cdf error {worst:e} at {at}");
}

#[test]
fn touch_probability_matches_f64() {
    let mut rng = Rng(5);
    let mut worst = 0f64;
    for _ in 0..100_000 {
        // Prices like Pyth's (exponent -8), levels within -60%..+150% of spot,
        // volatility 5%..300%, deadlines from one minute to a year.
        let spot = rng.log_range(1.0, 200_000.0);
        let level = spot * rng.log_range(0.4, 2.5);
        let (s, h) = ((spot * 1e8) as i64, (level * 1e8) as i64);
        if s == h {
            continue;
        }
        let sigma_bps = rng.range(500.0, 30_000.0) as u32;
        let seconds = rng.log_range(60.0, 31_536_000.0) as i64;
        let got = to_f(touch_probability(s, h, sigma_bps, seconds).unwrap());
        let want = touch_ref(s as f64, h as f64, sigma_bps as f64 / 1e4, seconds as f64);
        worst = worst.max((got - want).abs());
    }
    println!("touch_probability: worst absolute error {worst:e}");
    // 1e-8 of a dollar per share: far below a cent on any realistic position.
    assert!(worst < 1e-8, "touch error {worst:e}");
}

#[test]
fn spec_example_sol_long_at_10x() {
    // The spec: SOL at $150, a 10x long liquidated at $135.75, 75% volatility, one day.
    // Expected about 1.16% to touch, Yes at about 1.28 cents: $12.80 per $1,000 of cover.
    let q = quote(15_000_000_000, 13_575_000_000, 7_500, 86_400, &PricingParams::DEFAULT, false).unwrap();
    let p = to_f(q.probability);
    let yes = to_f(q.yes_price);
    println!("P = {p:.6}, Yes = {yes:.6}, cost of $1,000 = ${:.2}", yes * 1000.0);
    assert!((p - 0.0116).abs() < 0.0005, "P = {p}");
    assert!((yes * 1000.0 - 12.8).abs() < 0.6, "yes = {yes}");
    let shares = 1_000_000_000; // $1,000 of payout in USDC base units
    assert_eq!(cost_of(shares, q.yes_price).unwrap(), ((shares as i128 * q.yes_price + SCALE - 1) / SCALE) as u64);
}

#[test]
fn up_touch_never_exceeds_martingale_bound() {
    // Optional stopping: a martingale started at S reaches H > S with probability <= S/H.
    let mut rng = Rng(6);
    for _ in 0..50_000 {
        let s = rng.log_range(1e6, 1e13) as i64;
        let h = (s as f64 * rng.log_range(1.0001, 3.0)) as i64;
        let p = touch_probability(s, h, rng.range(100.0, 40_000.0) as u32, rng.log_range(1.0, 1e8) as i64).unwrap();
        assert!(p <= ratio(s, h).unwrap() + 2, "P = {p} above S/H for {s} -> {h}");
    }
}

#[test]
fn probability_rises_with_time_volatility_and_nearness() {
    let s = 6_668_000_000i64; // $66.68
    let h = 6_000_000_000i64; // $60.00
    let base = touch_probability(s, h, 7_500, 86_400).unwrap();
    assert!(touch_probability(s, h, 7_500, 3 * 86_400).unwrap() > base);
    assert!(touch_probability(s, h, 9_000, 86_400).unwrap() > base);
    assert!(touch_probability(s, 6_300_000_000, 7_500, 86_400).unwrap() > base);
    assert!(base > 0 && base < ONE);
}

#[test]
fn both_sides_together_never_beat_the_pool() {
    // Yes + No >= 1 for every market, busy or not: buying both is never a free payout.
    let mut rng = Rng(7);
    for _ in 0..50_000 {
        let s = rng.log_range(1e6, 1e13) as i64;
        let h = (s as f64 * rng.log_range(0.3, 3.0)) as i64;
        if s == h {
            continue;
        }
        let busy = rng.next() % 2 == 0;
        let q = quote(s, h, rng.range(100.0, 40_000.0) as u32, rng.log_range(60.0, 6e5) as i64, &PricingParams::DEFAULT, busy).unwrap();
        assert!(q.yes_price + q.no_price >= ONE, "yes {} + no {} < 1", q.yes_price, q.no_price);
        assert!(q.yes_price <= from_bps(9_900) && q.no_price >= from_bps(100));
        assert!(q.yes_price >= q.probability.min(from_bps(9_900)), "Yes sold under the model");
    }
}

#[test]
fn rounding_favours_the_pool() {
    let mut rng = Rng(8);
    for _ in 0..100_000 {
        let shares = rng.next() % 10_000_000_000;
        let price = (rng.next() % SCALE as u64) as Fx;
        let c = cost_of(shares, price).unwrap() as i128;
        let exact = shares as i128 * price;
        assert!(c * SCALE >= exact && (c - 1) * SCALE < exact.max(1), "cost {c} for {shares} at {price}");
    }
}
