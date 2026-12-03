//! Randomized trading against a shadow model of what every position is owed.
//!
//! After every step: the vault backs every outcome, the pool's totals equal the sum of
//! its markets, each open market reserves its worse outcome, and each resolved market
//! reserves exactly its unpaid winners. Every buy's cost is recomputed with the math
//! crate, and every payout is compared with the shadow model's. At the end, everything
//! is settled and claimed, nothing stays reserved, and the LP can withdraw it all.

use std::collections::HashMap;

use airbag::{
    error::AirbagError,
    state::{Direction, MarketStatus, Side},
};
use anchor_lang::prelude::Pubkey;

use crate::harness::*;

const BUFFER_SECS: i64 = 5;
const CHALLENGE_SECS: i64 = 30;
const GRACE_SECS: i64 = 120;

/// SplitMix64: small, seedable, good enough to drive a fuzz loop.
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
    fn range(&mut self, lo: i64, hi: i64) -> i64 {
        lo + self.below((hi - lo + 1) as u64) as i64
    }
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
}

struct MarketInfo {
    address: Pubkey,
    level: i64,
    deadline: i64,
    direction: Direction,
}

#[derive(Default)]
struct Book {
    /// (shares, cost, bought_at) per Yes lot.
    yes: Vec<(u64, u64, i64)>,
    no_shares: u64,
}

impl Book {
    fn owed(&self, status: MarketStatus) -> u64 {
        match status {
            MarketStatus::ResolvedYes { touch_time, .. } => self
                .yes
                .iter()
                .map(|&(shares, cost, at)| if at < touch_time - BUFFER_SECS { shares } else { cost })
                .sum(),
            MarketStatus::ResolvedNo { .. } => self.no_shares,
            MarketStatus::Open => panic!("not resolved"),
        }
    }
}

struct World {
    env: Env,
    rng: Rng,
    keeper: User,
    traders: Vec<User>,
    markets: Vec<MarketInfo>,
    books: HashMap<(usize, usize), Book>,
    spot: i64,
    stats: Stats,
}

#[derive(Default, Debug)]
struct Stats {
    markets: usize,
    buys: usize,
    rejected_buys: usize,
    touches: usize,
    expiries: usize,
    claims: usize,
    paid: u64,
}

impl World {
    fn new(seed: u64) -> Self {
        let mut env = Env::new();
        let keeper = env.user(0);
        let traders = (0..4).map(|_| env.user(40_000 * USD)).collect();
        World {
            env,
            rng: Rng(seed),
            keeper,
            traders,
            markets: Vec::new(),
            books: HashMap::new(),
            spot: dollars(65.0),
            stats: Stats::default(),
        }
    }

    fn status(&self, i: usize) -> MarketStatus {
        self.env.market_state(&self.markets[i].address).status
    }

    /// The keeper proves every touch inside a window and expires every finished market.
    fn keeper_pass(&mut self) {
        for i in 0..self.markets.len() {
            if !matches!(self.status(i), MarketStatus::Open) {
                continue;
            }
            let m = &self.markets[i];
            let (address, now) = (m.address, self.env.now);
            if now <= m.deadline && m.direction.is_touched(self.spot, m.level) {
                let keeper = &self.keeper;
                assert_ok(&self.env.settle_touch(keeper, &address));
                self.stats.touches += 1;
            } else if now > m.deadline + GRACE_SECS {
                let keeper = &self.keeper;
                assert_ok(&self.env.settle_no(keeper, &address));
                self.stats.expiries += 1;
            }
        }
    }

    fn create_market(&mut self) {
        let pct = self.rng.range(5, 60) as f64 / 1_000.0;
        let up = self.rng.below(2) == 0;
        let raw = self.spot as f64 * if up { 1.0 + pct } else { 1.0 - pct };
        let level = (raw as i64 / TICK as i64) * TICK as i64;
        let Some(direction) = Direction::between(self.spot, level) else { return };
        let now = self.env.now;
        let deadline = ((now + self.rng.range(300, 4 * 3_600)) / 300 + 1) * 300;
        let address = self.env.market_address(level, deadline, direction);
        if self.markets.iter().any(|m| m.address == address) {
            return;
        }
        let creator = self.rng.below(self.traders.len() as u64) as usize;
        let ix = self.env.ix_create_market(&self.traders[creator].pubkey(), self.env.price, level, deadline, direction);
        let key = self.traders[creator].key.insecure_clone();
        assert_ok(&self.env.send(&[ix], &[&key]));
        self.markets.push(MarketInfo { address, level, deadline, direction });
        self.stats.markets += 1;
    }

    fn buy(&mut self) {
        let open: Vec<usize> = (0..self.markets.len())
            .filter(|&i| matches!(self.status(i), MarketStatus::Open) && self.env.now < self.markets[i].deadline)
            .collect();
        if open.is_empty() {
            return;
        }
        let i = open[self.rng.below(open.len() as u64) as usize];
        let t = self.rng.below(self.traders.len() as u64) as usize;
        let side = if self.rng.below(3) == 0 { Side::No } else { Side::Yes };
        let shares = self.rng.range(1, 3_000) as u64 * USD;
        if self.env.balance(&self.traders[t].usdc) < shares {
            return;
        }

        // What the program must charge, from the state before the trade.
        let pool = self.env.pool_state();
        let market = self.env.market_state(&self.markets[i].address);
        let nav = self.env.vault_balance().saturating_sub(pool.marked_liabilities);
        let busy = side == Side::Yes
            && market.yes_shares as u128 * 10_000 > pool.params.busy_threshold_bps as u128 * nav as u128;
        let (level, deadline, address) = (self.markets[i].level, self.markets[i].deadline, self.markets[i].address);
        let expected = self.env.expected_cost(self.spot, level, deadline, side, shares, busy);

        let before = self.env.balance(&self.traders[t].usdc);
        let trader = &self.traders[t];
        let result = self.env.buy(trader, &address, side, shares, u64::MAX);
        match &result {
            Ok(_) => {
                let cost = before - self.env.balance(&self.traders[t].usdc);
                assert_eq!(cost, expected, "on-chain cost matches the math crate");
                let book = self.books.entry((i, t)).or_default();
                match side {
                    Side::Yes => book.yes.push((shares, cost, self.env.now)),
                    Side::No => book.no_shares += shares,
                }
                self.stats.buys += 1;
            }
            Err(_) => {
                let allowed = [
                    AirbagError::YesNotOffered,
                    AirbagError::MarketCapExceeded,
                    AirbagError::InsufficientBacking,
                    AirbagError::PositionFull,
                ]
                .map(u32::from);
                let code = error_code(&result);
                assert!(
                    code.is_some_and(|c| allowed.contains(&c)),
                    "unexpected buy failure {code:?}: {:?}",
                    result.err().map(|f| f.meta.logs)
                );
                self.stats.rejected_buys += 1;
            }
        }
    }

    /// Claims one random claimable position and checks it against the shadow book.
    fn claim_one(&mut self, any: bool) -> bool {
        let now = self.env.now;
        let mut keys: Vec<(usize, usize)> = self
            .books
            .keys()
            .copied()
            .filter(|&(i, _)| match self.status(i) {
                MarketStatus::ResolvedYes { resolved_at, .. } => now >= resolved_at + CHALLENGE_SECS,
                MarketStatus::ResolvedNo { .. } => true,
                MarketStatus::Open => false,
            })
            .collect();
        if keys.is_empty() {
            return false;
        }
        keys.sort();
        let (i, t) = if any { keys[0] } else { keys[self.rng.below(keys.len() as u64) as usize] };
        let owed = self.books[&(i, t)].owed(self.status(i));
        let address = self.markets[i].address;
        let before = self.env.balance(&self.traders[t].usdc);
        let (keeper, trader) = (&self.keeper, &self.traders[t]);
        assert_ok(&self.env.claim_for(keeper, trader, &address));
        let paid = self.env.balance(&self.traders[t].usdc) - before;
        assert_eq!(paid, owed, "payout matches the shadow model");
        self.books.remove(&(i, t));
        self.stats.claims += 1;
        self.stats.paid += paid;
        true
    }

    fn check(&self) {
        let pool = self.env.pool_state();
        let vault = self.env.vault_balance();
        assert!(vault >= pool.reserved, "backing: vault {vault} < reserved {}", pool.reserved);
        let (mut reserved, mut marked, mut open) = (0u64, 0u64, 0u32);
        for (i, info) in self.markets.iter().enumerate() {
            let m = self.env.market_state(&info.address);
            reserved += m.reserved;
            marked += m.marked;
            let books = self.books.iter().filter(|((mi, _), _)| *mi == i).map(|(_, b)| b);
            let (yes, no): (u64, u64) = books.fold((0, 0), |(y, n), b| {
                (y + b.yes.iter().map(|l| l.0).sum::<u64>(), n + b.no_shares)
            });
            match m.status {
                MarketStatus::Open => {
                    open += 1;
                    assert_eq!((m.yes_shares, m.no_shares), (yes, no));
                    assert_eq!(m.reserved, yes.max(no), "open market reserves its worse outcome");
                }
                MarketStatus::ResolvedYes { .. } => assert_eq!(m.reserved, yes, "unclaimed Yes shares"),
                MarketStatus::ResolvedNo { .. } => assert_eq!(m.reserved, no, "unclaimed No shares"),
            }
        }
        assert_eq!(pool.reserved, reserved, "pool reserve = sum of markets");
        assert_eq!(pool.marked_liabilities, marked, "pool mark = sum of markets");
        assert_eq!(pool.open_markets, open);
    }
}

fn run(seed: u64, steps: usize) -> Stats {
    let mut w = World::new(seed);
    let (lp, lp_shares) = w.env.fund_pool(60_000 * USD);
    w.env.price_now(w.spot);

    for _ in 0..steps {
        let dt = w.rng.range(5, 240);
        w.env.advance(dt);
        let shock = (w.rng.unit() - 0.5) * 0.014;
        w.spot = ((w.spot as f64) * (1.0 + shock)) as i64;
        let spot = w.spot;
        w.env.price_now(spot);
        w.keeper_pass();
        match w.rng.below(10) {
            0 | 1 => w.create_market(),
            2..=6 => w.buy(),
            7 | 8 => {
                w.claim_one(false);
            }
            _ => {
                let shares = w.env.balance(&lp_shares) / 20;
                let r = w.env.withdraw(&lp, lp_shares, shares);
                if r.is_err() {
                    assert_error(&r, AirbagError::WithdrawExceedsFree);
                }
            }
        }
        w.check();
    }

    // Wind down: past every deadline, resolve everything, pay everyone.
    let last = w.markets.iter().map(|m| m.deadline).max().unwrap_or(w.env.now);
    w.env.set_time(last.max(w.env.now) + GRACE_SECS + 1);
    let spot = w.spot;
    w.env.price_now(spot);
    w.keeper_pass();
    w.env.advance(CHALLENGE_SECS);
    while w.claim_one(true) {}
    w.check();

    let pool = w.env.pool_state();
    assert_eq!((pool.reserved, pool.marked_liabilities, pool.open_markets), (0, 0, 0));
    assert!(w.books.is_empty(), "every position was paid");
    for m in &w.markets {
        assert_eq!(w.env.market_state(&m.address).positions, 0);
    }

    // With nothing at risk, the LP can take everything but rounding dust.
    let all = w.env.balance(&lp_shares);
    assert_ok(&w.env.withdraw(&lp, lp_shares, all));
    let dust = w.env.vault_balance();
    assert!(dust <= 1_000, "dust {dust}");
    w.stats
}

#[test]
fn backing_and_bookkeeping_hold_under_random_trading() {
    let mut total = Stats::default();
    for seed in 1..=4u64 {
        let s = run(seed * 7_919, 220);
        total.markets += s.markets;
        total.buys += s.buys;
        total.rejected_buys += s.rejected_buys;
        total.touches += s.touches;
        total.expiries += s.expiries;
        total.claims += s.claims;
        total.paid += s.paid;
    }
    println!("{total:?}");
    assert!(total.buys > 100 && total.touches > 5 && total.expiries > 5 && total.claims > 50, "{total:?}");
}
