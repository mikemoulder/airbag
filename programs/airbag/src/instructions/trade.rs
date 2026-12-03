//! Buying Yes or No from the pool, priced on chain from a verified Pyth price.
//!
//! The pool is the only counterparty. Every buy re-marks its market at the model's
//! probability, re-sizes the market's reserve to its worst outcome, and must leave the
//! vault able to pay every outcome of every market.

use airbag_math::{self as math, Fx, ONE};
use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use super::vault::collect_into_vault;
use crate::{error::AirbagError, events::*, pyth::VerifiedPrice, state::*};

#[event_cpi]
#[derive(Accounts)]
pub struct UserBuy<'info> {
    pub buyer: Signer<'info>,
    #[account(mut, has_one = vault)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(has_one = pool)]
    pub asset: Box<Account<'info, Asset>>,
    #[account(mut, has_one = pool, has_one = asset)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut,
        has_one = market,
        constraint = position.holder == buyer.key() @ AirbagError::NotPositionHolder
    )]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: a Pyth PriceUpdateV2, verified by `VerifiedPrice::load`.
    pub price_update: UncheckedAccount<'info>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = buyer)]
    pub buyer_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// The market's open shares valued at the model: Yes at P, No at 1 - P, rounded up.
pub fn mark(yes_shares: u64, no_shares: u64, probability: Fx) -> Result<u64> {
    let yes = math::expected_payout(yes_shares, probability).map_err(|_| error!(AirbagError::MathOverflow))?;
    let no = math::expected_payout(no_shares, ONE - probability.clamp(0, ONE))
        .map_err(|_| error!(AirbagError::MathOverflow))?;
    yes.checked_add(no).ok_or_else(|| error!(AirbagError::MathOverflow))
}

pub fn handle_user_buy(ctx: Context<UserBuy>, side: Side, shares: u64, max_cost: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let params = ctx.accounts.pool.params;
    require!(ctx.accounts.pool.operating_state == OperatingState::Active, AirbagError::BuysPaused);
    require!(ctx.accounts.asset.enabled, AirbagError::AssetDisabled);
    require!(shares >= params.min_order, AirbagError::OrderTooSmall);

    let (level, direction, deadline) = {
        let m = &ctx.accounts.market;
        require!(m.is_open(), AirbagError::MarketNotOpen);
        require!(now < m.deadline, AirbagError::MarketExpired);
        (m.level, m.direction, m.deadline)
    };

    // A fresh, fully verified price on the untouched side of the level.
    let price = VerifiedPrice::load(&ctx.accounts.price_update)?;
    price.check_for_asset(&ctx.accounts.asset, params.max_conf_bps)?;
    price.check_fresh(now, params.max_price_age_secs)?;
    require!(!direction.is_touched(price.price, level), AirbagError::LevelAlreadyTouched);

    // Price the order. A level is busy when its Yes payouts already exceed the busy share
    // of the pool; Yes there costs the higher busy margin. No never does: it offsets risk.
    let nav = ctx.accounts.pool.net_asset_value(ctx.accounts.vault.amount);
    let busy = side == Side::Yes
        && ctx.accounts.market.yes_shares as u128 * 10_000
            > params.busy_threshold_bps as u128 * nav as u128;
    let quote = math::quote(
        price.price,
        level,
        ctx.accounts.asset.sigma_bps,
        deadline - now,
        &params.pricing(),
        busy,
    )
    .map_err(|_| error!(AirbagError::PricingFailed))?;
    let unit_price = match side {
        Side::Yes => {
            require!(
                quote.yes_price < math::from_bps(params.max_yes_price_bps),
                AirbagError::YesNotOffered
            );
            quote.yes_price
        }
        Side::No => quote.no_price,
    };
    let cost = math::cost_of(shares, unit_price).map_err(|_| error!(AirbagError::MathOverflow))?;
    require!(cost > 0, AirbagError::OrderTooSmall);
    require!(cost <= max_cost, AirbagError::SlippageExceeded);

    // New market totals: reserve to the worst outcome, mark at the model's probability.
    let market = &mut ctx.accounts.market;
    let (old_reserved, old_marked) = (market.reserved, market.marked);
    match side {
        Side::Yes => {
            market.yes_shares = market.yes_shares.checked_add(shares).ok_or(AirbagError::MathOverflow)?;
            market.yes_premiums = market.yes_premiums.checked_add(cost).ok_or(AirbagError::MathOverflow)?;
        }
        Side::No => {
            market.no_shares = market.no_shares.checked_add(shares).ok_or(AirbagError::MathOverflow)?;
            market.no_premiums = market.no_premiums.checked_add(cost).ok_or(AirbagError::MathOverflow)?;
        }
    }
    market.reserved = market.worst_case_payout();
    market.marked = mark(market.yes_shares, market.no_shares, quote.probability)?;
    require!(
        market.worst_case_loss() as u128 * 10_000 <= params.max_market_loss_bps as u128 * nav as u128,
        AirbagError::MarketCapExceeded
    );
    let (new_reserved, new_marked) = (market.reserved, market.marked);
    ctx.accounts.pool.rebase_market(old_reserved, new_reserved, old_marked, new_marked)?;

    match side {
        Side::Yes => ctx.accounts.position.add_yes_lot(shares, cost, now)?,
        Side::No => ctx.accounts.position.add_no(shares, cost)?,
    }

    collect_into_vault(&ctx.accounts.buyer_usdc, &ctx.accounts.vault, &ctx.accounts.buyer, cost)?;
    ctx.accounts.vault.reload()?;
    ctx.accounts.pool.assert_fully_backed(ctx.accounts.vault.amount)?;

    let event = Bought {
        market: ctx.accounts.market.key(),
        holder: ctx.accounts.buyer.key(),
        side,
        shares,
        cost,
        probability: quote.probability as u64,
        unit_price: unit_price as u64,
        spot: price.price,
        spot_time: price.publish_time,
        busy,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}
