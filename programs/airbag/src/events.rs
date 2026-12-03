//! Events, emitted through a self-CPI (`emit_cpi!`) so they are stored in instruction
//! data, never truncated like logs. Each carries the pool's `seq`, which increments by
//! one per event: a gap tells an indexer it missed something.

use anchor_lang::prelude::*;

use crate::state::{Direction, OperatingState, Side};

#[event]
pub struct PoolInitialized {
    pub pool: Pubkey,
    pub authority: Pubkey,
    pub usdc_mint: Pubkey,
    pub seq: u64,
}

#[event]
pub struct PoolStateChanged {
    pub pool: Pubkey,
    pub operating_state: OperatingState,
    pub seq: u64,
}

#[event]
pub struct VolatilitySet {
    pub asset: Pubkey,
    pub sigma_bps: u32,
    pub set_by: Pubkey,
    pub seq: u64,
}

#[event]
pub struct LiquidityAdded {
    pub provider: Pubkey,
    pub amount: u64,
    pub shares: u64,
    pub nav_before: u64,
    pub seq: u64,
}

#[event]
pub struct LiquidityRemoved {
    pub provider: Pubkey,
    pub amount: u64,
    pub shares: u64,
    pub nav_before: u64,
    pub seq: u64,
}

#[event]
pub struct MarketCreated {
    pub market: Pubkey,
    pub asset: Pubkey,
    pub level: i64,
    pub direction: Direction,
    pub deadline: i64,
    pub price_at_open: i64,
    pub creator: Pubkey,
    pub seq: u64,
}

#[event]
pub struct Bought {
    pub market: Pubkey,
    pub holder: Pubkey,
    pub side: Side,
    pub shares: u64,
    pub cost: u64,
    /// Model touch probability, scaled by 1e12.
    pub probability: u64,
    /// Price per share, scaled by 1e12.
    pub unit_price: u64,
    /// The Pyth price the quote used, and its publish time.
    pub spot: i64,
    pub spot_time: i64,
    pub busy: bool,
    pub seq: u64,
}

#[event]
pub struct TouchProven {
    pub market: Pubkey,
    /// The Pyth price account that proved the touch.
    pub price_account: Pubkey,
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prover: Pubkey,
    pub tip: u64,
    pub seq: u64,
}

#[event]
pub struct TouchCorrected {
    pub market: Pubkey,
    pub price_account: Pubkey,
    pub price: i64,
    pub publish_time: i64,
    /// The touch time this proof replaced.
    pub replaced_touch_time: i64,
    pub prover: Pubkey,
    pub seq: u64,
}

#[event]
pub struct ResolvedNo {
    pub market: Pubkey,
    pub resolved_at: i64,
    pub settler: Pubkey,
    pub tip: u64,
    pub seq: u64,
}

#[event]
pub struct Claimed {
    pub market: Pubkey,
    pub holder: Pubkey,
    pub claimed_by: Pubkey,
    /// Total paid to the holder, including refunds.
    pub paid: u64,
    /// The part of `paid` that refunds Yes lots bought at or after the touch.
    pub refunded: u64,
    pub seq: u64,
}
