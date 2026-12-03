use airbag_math::PricingParams;
use anchor_lang::prelude::*;

use crate::error::AirbagError;

/// The pool's kill switch. It can stop new risk; it can never stop payouts.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum OperatingState {
    /// Markets, buys, settlement, claims and liquidity all run.
    Active,
    /// No new markets or buys. Settlement, claims and withdrawals keep working.
    BuysPaused,
}

/// Risk and pricing settings, all set by the pool authority within validated ranges.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub struct PoolParams {
    /// Yes price as a multiple of the touch probability (11_000 = 1.10x).
    pub yes_margin_bps: u32,
    /// Yes multiple at busy levels (12_500 = 1.25x).
    pub busy_margin_bps: u32,
    /// No price is 1 - probability x this factor (9_000 = 0.90).
    pub no_factor_bps: u32,
    /// Minimum Yes price per day of cover (5 = 0.05% of the payout per day).
    pub min_yes_bps_per_day: u32,
    /// Highest Yes price offered (9_900 = 99 cents). At or above it, Yes is not sold.
    pub max_yes_price_bps: u32,
    /// Lowest No price offered (100 = 1 cent).
    pub min_no_price_bps: u32,
    /// A level is busy once its market locks more than this share of the pool's NAV.
    pub busy_threshold_bps: u32,
    /// No single market's worst-case loss (largest payout minus its premiums) may
    /// exceed this share of the pool's net asset value.
    pub max_market_loss_bps: u32,
    /// Buys need a Pyth price at most this old.
    pub max_price_age_secs: u32,
    /// Largest accepted confidence interval, as a share of the price.
    pub max_conf_bps: u32,
    /// A market resolves No only this long after its deadline, leaving room for late proofs.
    pub settle_grace_secs: u32,
    /// After a touch is proven, claims wait this long. Meanwhile anyone may replace the
    /// proof with an earlier verified touch: the earliest proven touch always wins.
    pub challenge_secs: u32,
    /// A Yes lot is paid only if bought more than this many seconds before the touch,
    /// covering drift between the chain clock and Pyth's. Later lots are refunded at cost.
    pub touch_buffer_secs: u32,
    /// USDC base units paid from the pool to whoever settles a market.
    pub settle_tip: u64,
    /// Smallest order, in shares (base units of payout).
    pub min_order: u64,
}

impl PoolParams {
    /// Launch settings: the spec's margins, a 60 s price age (devnet's sponsored Pyth
    /// accounts refresh about every 30 s), a 1% confidence ceiling.
    pub const DEFAULT: Self = Self {
        yes_margin_bps: 11_000,
        busy_margin_bps: 12_500,
        no_factor_bps: 9_000,
        min_yes_bps_per_day: 5,
        max_yes_price_bps: 9_900,
        min_no_price_bps: 100,
        busy_threshold_bps: 500,
        max_market_loss_bps: 1_000,
        max_price_age_secs: 60,
        max_conf_bps: 100,
        settle_grace_secs: 120,
        challenge_secs: 30,
        touch_buffer_secs: 5,
        settle_tip: 100_000,
        min_order: 1_000_000,
    };

    pub fn validate(&self) -> Result<()> {
        let ok = self.yes_margin_bps >= 10_000
            && self.busy_margin_bps >= self.yes_margin_bps
            && self.busy_margin_bps <= 30_000
            && self.no_factor_bps <= 10_000
            && self.max_yes_price_bps <= 10_000
            && self.min_no_price_bps <= 10_000
            && self.busy_threshold_bps <= 10_000
            && self.max_market_loss_bps > 0
            && self.max_market_loss_bps <= 10_000
            && self.max_price_age_secs > 0
            && self.max_price_age_secs <= 600
            && self.max_conf_bps > 0
            && self.max_conf_bps <= 1_000
            && self.settle_grace_secs <= 3_600
            && self.challenge_secs <= 3_600
            && self.touch_buffer_secs <= 300
            && self.settle_tip <= 10_000_000
            && self.min_order > 0;
        require!(ok, AirbagError::InvalidParams);
        Ok(())
    }

    pub fn pricing(&self) -> PricingParams {
        PricingParams {
            yes_margin_bps: self.yes_margin_bps,
            busy_margin_bps: self.busy_margin_bps,
            no_factor_bps: self.no_factor_bps,
            min_yes_bps_per_day: self.min_yes_bps_per_day,
            max_yes_price_bps: self.max_yes_price_bps,
            min_no_price_bps: self.min_no_price_bps,
        }
    }
}

/// One USDC pool: the market maker for every market.
///
/// Two liability totals, for two different questions:
/// - `reserved` answers "can every outcome be paid?" It is each open market's worst-case
///   payout, plus winnings owed on resolved markets. The vault never holds less.
/// - `marked_liabilities` answers "what are the pool's shares worth?" Open positions are
///   marked at the model's expected payout when sold, so net asset value does not count
///   premiums as profit before the risk behind them has passed.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub authority: Pubkey,
    /// May set asset volatility within the authority's bounds (the keeper).
    pub risk_authority: Pubkey,
    pub usdc_mint: Pubkey,
    pub vault: Pubkey,
    pub share_mint: Pubkey,
    pub operating_state: OperatingState,
    pub params: PoolParams,
    pub reserved: u64,
    pub marked_liabilities: u64,
    pub open_markets: u32,
    /// Increments with every event, so an indexer can detect a missed one.
    pub event_seq: u64,
    pub bump: u8,
    pub vault_bump: u8,
    pub share_mint_bump: u8,
    pub _padding: [u8; 64],
}

impl Pool {
    /// Money not needed to back any outcome: what liquidity providers may withdraw.
    pub fn free_capital(&self, vault_amount: u64) -> u64 {
        vault_amount.saturating_sub(self.reserved)
    }

    /// Vault minus open positions at model value and winnings owed.
    pub fn net_asset_value(&self, vault_amount: u64) -> u64 {
        vault_amount.saturating_sub(self.marked_liabilities)
    }

    /// Invariant 1, checked at the end of every instruction that moves money: the vault
    /// can pay every outcome of every market in full.
    pub fn assert_fully_backed(&self, vault_amount: u64) -> Result<()> {
        require!(vault_amount >= self.reserved, AirbagError::InsufficientBacking);
        Ok(())
    }

    pub fn next_event_seq(&mut self) -> u64 {
        self.event_seq += 1;
        self.event_seq
    }

    /// Moves the pool's totals when one market's reserve or mark changes.
    pub fn rebase_market(
        &mut self,
        old_reserved: u64,
        new_reserved: u64,
        old_marked: u64,
        new_marked: u64,
    ) -> Result<()> {
        self.reserved = self
            .reserved
            .checked_sub(old_reserved)
            .and_then(|v| v.checked_add(new_reserved))
            .ok_or(AirbagError::MathOverflow)?;
        self.marked_liabilities = self
            .marked_liabilities
            .checked_sub(old_marked)
            .and_then(|v| v.checked_add(new_marked))
            .ok_or(AirbagError::MathOverflow)?;
        Ok(())
    }
}
