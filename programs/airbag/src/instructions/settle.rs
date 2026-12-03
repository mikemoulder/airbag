//! Settlement. Permissionless, and never paused: anyone holding a verified Pyth price
//! can resolve a market, and the pool tips them for it.

use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use super::vault::pay_from_vault;
use crate::{error::AirbagError, events::*, pyth::VerifiedPrice, state::*};

/// Moves an open market to its resolution. Reserve and mark both become the winning
/// side's total payout. Returns the settler's tip: never more than the market's own
/// premiums (so settling cannot be farmed) or the pool's free capital (so the tip can
/// never touch money backing an outcome).
fn resolve(pool: &mut Pool, market: &mut Market, status: MarketStatus, payout: u64, vault: u64) -> Result<u64> {
    pool.rebase_market(market.reserved, payout, market.marked, payout)?;
    market.reserved = payout;
    market.marked = payout;
    market.status = status;
    pool.open_markets = pool.open_markets.saturating_sub(1);
    Ok(pool.params.settle_tip.min(market.premiums()).min(pool.free_capital(vault)))
}

#[event_cpi]
#[derive(Accounts)]
pub struct PublicSettleTouch<'info> {
    pub prover: Signer<'info>,
    #[account(mut, has_one = vault)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(has_one = pool)]
    pub asset: Box<Account<'info, Asset>>,
    #[account(mut, has_one = pool, has_one = asset)]
    pub market: Box<Account<'info, Market>>,
    /// CHECK: a Pyth PriceUpdateV2, verified by `VerifiedPrice::load`.
    pub price_update: UncheckedAccount<'info>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = prover)]
    pub prover_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Proves the level was touched: a fully verified Pyth price for the market's feed, at
/// or past the level, published inside [opened_at, deadline]. Any such price works,
/// including an old one, so a touch can be proven after the fact. On a market already
/// resolved Yes, an earlier proof replaces the touch time until the challenge window
/// closes: the earliest proven touch decides which Yes lots were bought in time.
pub fn handle_public_settle_touch(ctx: Context<PublicSettleTouch>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let params = ctx.accounts.pool.params;
    let price = VerifiedPrice::load(&ctx.accounts.price_update)?;
    price.check_for_asset(&ctx.accounts.asset, params.max_conf_bps)?;
    {
        let m = &ctx.accounts.market;
        require!(
            price.publish_time >= m.opened_at && price.publish_time <= m.deadline,
            AirbagError::TouchOutsideWindow
        );
        require!(m.direction.is_touched(price.price, m.level), AirbagError::NotTouched);
    }
    let prover = ctx.accounts.prover.key();
    let price_account = ctx.accounts.price_update.key();
    let market_key = ctx.accounts.market.key();

    if let MarketStatus::ResolvedYes { touch_time: replaced, .. } = ctx.accounts.market.status {
        ctx.accounts.market.status = ctx.accounts.market.status.correct_touch(
            price.publish_time,
            price.price,
            price.conf,
            prover,
            now,
            params.challenge_secs,
        )?;
        let event = TouchCorrected {
            market: market_key,
            price_account,
            price: price.price,
            publish_time: price.publish_time,
            replaced_touch_time: replaced,
            prover,
            seq: ctx.accounts.pool.next_event_seq(),
        };
        emit_cpi!(event);
        return Ok(());
    }

    let status = ctx.accounts.market.status.prove_touch(price.publish_time, price.price, price.conf, prover, now)?;
    let payout = ctx.accounts.market.yes_shares;
    let tip = resolve(&mut ctx.accounts.pool, &mut ctx.accounts.market, status, payout, ctx.accounts.vault.amount)?;
    pay_from_vault(&ctx.accounts.pool, &ctx.accounts.vault, &ctx.accounts.prover_usdc, tip)?;
    ctx.accounts.vault.reload()?;
    ctx.accounts.pool.assert_fully_backed(ctx.accounts.vault.amount)?;

    let event = TouchProven {
        market: market_key,
        price_account,
        price: price.price,
        conf: price.conf,
        exponent: price.exponent,
        publish_time: price.publish_time,
        prover,
        tip,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}

#[event_cpi]
#[derive(Accounts)]
pub struct PublicSettleNo<'info> {
    pub settler: Signer<'info>,
    #[account(mut, has_one = vault)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, has_one = pool)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = settler)]
    pub settler_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Resolves No once the deadline plus the grace period has passed with no touch proven.
/// The grace period leaves time for a proof published before the deadline to land.
pub fn handle_public_settle_no(ctx: Context<PublicSettleNo>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let grace = ctx.accounts.pool.params.settle_grace_secs;
    let status = ctx.accounts.market.status.expire(now, ctx.accounts.market.deadline, grace)?;
    let payout = ctx.accounts.market.no_shares;
    let tip = resolve(&mut ctx.accounts.pool, &mut ctx.accounts.market, status, payout, ctx.accounts.vault.amount)?;
    pay_from_vault(&ctx.accounts.pool, &ctx.accounts.vault, &ctx.accounts.settler_usdc, tip)?;
    ctx.accounts.vault.reload()?;
    ctx.accounts.pool.assert_fully_backed(ctx.accounts.vault.amount)?;

    let event = ResolvedNo {
        market: ctx.accounts.market.key(),
        resolved_at: now,
        settler: ctx.accounts.settler.key(),
        tip,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}
