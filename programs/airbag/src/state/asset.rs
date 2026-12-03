use anchor_lang::prelude::*;

/// A price feed markets can be opened on, with its volatility input.
#[account]
#[derive(InitSpace)]
pub struct Asset {
    pub pool: Pubkey,
    /// Pyth feed id, for example SOL/USD.
    pub feed_id: [u8; 32],
    /// Display symbol, zero padded ("SOL").
    pub symbol: [u8; 8],
    /// Pyth exponent of the feed (SOL/USD: -8). Levels use the same units as prices.
    pub exponent: i32,
    /// Levels must be multiples of this (SOL: $0.01 = 1_000_000 at exponent -8).
    pub level_tick: u64,
    /// Annualised volatility used for pricing (7_500 = 75%).
    pub sigma_bps: u32,
    /// The risk authority may only move volatility inside these bounds.
    pub min_sigma_bps: u32,
    pub max_sigma_bps: u32,
    pub sigma_updated_at: i64,
    pub enabled: bool,
    pub bump: u8,
    pub _padding: [u8; 32],
}
