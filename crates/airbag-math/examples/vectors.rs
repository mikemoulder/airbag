//! Prints golden test vectors as JSON, so ports of this crate (the browser's quote code)
//! can prove they compute bit-identical results.
//!
//! cargo run -p airbag-math --example vectors > crates/airbag-math/vectors.json

use airbag_math::*;

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

fn main() {
    let mut rng = Rng(2026_12_03);
    let mut out = Vec::new();
    for _ in 0..500 {
        let spot = 100_000_000 + rng.below(20_000_000_000_000) as i64; // $1 .. $200,000 at expo -8
        let level = (spot as i128 * (300 + rng.below(2_200)) as i128 / 1_000) as i64; // 0.3x .. 2.5x
        let sigma_bps = 500 + rng.below(25_000) as u32;
        let seconds = 60 + rng.below(30 * 86_400) as i64;
        let busy = rng.below(4) == 0;
        let shares = 1 + rng.below(5_000_000_000);
        let q = quote(spot, level, sigma_bps, seconds, &PricingParams::DEFAULT, busy).unwrap();
        out.push(format!(
            concat!(
                "{{\"spot\":\"{}\",\"level\":\"{}\",\"sigmaBps\":{},\"seconds\":\"{}\",\"busy\":{},",
                "\"shares\":\"{}\",\"probability\":\"{}\",\"yesPrice\":\"{}\",\"noPrice\":\"{}\",",
                "\"yesCost\":\"{}\",\"noCost\":\"{}\"}}"
            ),
            spot,
            level,
            sigma_bps,
            seconds,
            busy,
            shares,
            q.probability,
            q.yes_price,
            q.no_price,
            cost_of(shares, q.yes_price).unwrap(),
            cost_of(shares, q.no_price).unwrap(),
        ));
    }
    println!("{{\"scale\":\"{}\",\"params\":\"PricingParams::DEFAULT\",\"quotes\":[\n{}\n]}}", SCALE, out.join(",\n"));
}
