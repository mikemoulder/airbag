//! Airbag: "Will the price touch $X before T?" markets on any level and deadline, with
//! one USDC pool as market maker, priced on chain and settled by verified Pyth prices.

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod pyth;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("6yupBUCD1Qx1R6gvJaRYsiobvtQbNYNL9FquMSqhXmtT");

#[program]
pub mod airbag {
    use super::*;

    pub fn devnet_init_test_usdc(ctx: Context<DevnetInitTestUsdc>) -> Result<()> {
        handle_devnet_init_test_usdc(ctx)
    }

    pub fn devnet_claim_test_usdc(ctx: Context<DevnetClaimTestUsdc>, amount: u64) -> Result<()> {
        handle_devnet_claim_test_usdc(ctx, amount)
    }

    pub fn admin_init_pool(
        ctx: Context<AdminInitPool>,
        params: PoolParams,
        risk_authority: Pubkey,
    ) -> Result<()> {
        handle_admin_init_pool(ctx, params, risk_authority)
    }

    pub fn admin_add_asset(ctx: Context<AdminAddAsset>, args: AddAssetArgs) -> Result<()> {
        handle_admin_add_asset(ctx, args)
    }

    pub fn admin_set_params(ctx: Context<AdminSetParams>, params: PoolParams) -> Result<()> {
        handle_admin_set_params(ctx, params)
    }

    pub fn admin_set_operating_state(
        ctx: Context<AdminSetOperatingState>,
        operating_state: OperatingState,
    ) -> Result<()> {
        handle_admin_set_operating_state(ctx, operating_state)
    }

    pub fn admin_set_asset(
        ctx: Context<AdminSetAsset>,
        enabled: bool,
        min_sigma_bps: u32,
        max_sigma_bps: u32,
    ) -> Result<()> {
        handle_admin_set_asset(ctx, enabled, min_sigma_bps, max_sigma_bps)
    }

    pub fn risk_set_volatility(ctx: Context<RiskSetVolatility>, sigma_bps: u32) -> Result<()> {
        handle_risk_set_volatility(ctx, sigma_bps)
    }

    pub fn lp_deposit(ctx: Context<LpDeposit>, amount: u64) -> Result<()> {
        handle_lp_deposit(ctx, amount)
    }

    pub fn lp_withdraw(ctx: Context<LpWithdraw>, shares: u64) -> Result<()> {
        handle_lp_withdraw(ctx, shares)
    }

    pub fn user_create_market(
        ctx: Context<UserCreateMarket>,
        level: i64,
        deadline: i64,
        direction: Direction,
    ) -> Result<()> {
        handle_user_create_market(ctx, level, deadline, direction)
    }

    pub fn user_open_position(ctx: Context<UserOpenPosition>) -> Result<()> {
        handle_user_open_position(ctx)
    }

    pub fn user_buy(ctx: Context<UserBuy>, side: Side, shares: u64, max_cost: u64) -> Result<()> {
        handle_user_buy(ctx, side, shares, max_cost)
    }

    pub fn public_settle_touch(ctx: Context<PublicSettleTouch>) -> Result<()> {
        handle_public_settle_touch(ctx)
    }

    pub fn public_settle_no(ctx: Context<PublicSettleNo>) -> Result<()> {
        handle_public_settle_no(ctx)
    }

    pub fn public_claim(ctx: Context<PublicClaim>) -> Result<()> {
        handle_public_claim(ctx)
    }
}
