use anchor_lang::prelude::*;

#[constant]
pub const POOL_SEED: &[u8] = b"pool";
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";
#[constant]
pub const SHARE_MINT_SEED: &[u8] = b"share_mint";
#[constant]
pub const ASSET_SEED: &[u8] = b"asset";
#[constant]
pub const MARKET_SEED: &[u8] = b"market";
#[constant]
pub const POSITION_SEED: &[u8] = b"position";
#[constant]
pub const TEST_USDC_SEED: &[u8] = b"test_usdc";

/// Pyth's Solana receiver program. It owns every price account it has verified against
/// Wormhole's guardian signatures, on mainnet and devnet alike.
pub const PYTH_RECEIVER_ID: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// USDC uses 6 decimals. A market share pays 1_000_000 base units ($1).
pub const USDC_DECIMALS: u8 = 6;

/// LP shares carry 3 more decimals than USDC: the virtual-share offset below.
pub const LP_SHARE_DECIMALS: u8 = 9;

/// Yes lots kept per position. Each keeps its own purchase time, because a lot bought at
/// or after the proven touch is refunded instead of paid.
pub const MAX_YES_LOTS: usize = 16;

/// Deadlines sit on a 5-minute grid, so the same question maps to the same market.
pub const DEADLINE_GRID_SECS: i64 = 300;
/// Shortest market: 5 minutes. Longest: 7 days.
pub const MIN_MARKET_SECS: i64 = 300;
pub const MAX_MARKET_SECS: i64 = 7 * 86_400;

/// The LP share price counts 1_000 virtual shares and 1 virtual base unit of USDC
/// (OpenZeppelin's ERC-4626 decimals offset). Donating to an empty pool to inflate the
/// share price then costs the attacker about half the donation instead of robbing the
/// next depositor, and shares can never claim more USDC than the vault holds.
pub const LP_VIRTUAL_SHARES: u64 = 1_000;
pub const LP_VIRTUAL_ASSETS: u64 = 1;

/// The test-USDC faucet hands out at most this much per call ($10,000).
pub const FAUCET_MAX_PER_CALL: u64 = 10_000_000_000;
