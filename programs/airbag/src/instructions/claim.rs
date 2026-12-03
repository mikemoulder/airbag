//! Paying out a resolved position. Anyone may call it (the keeper pushes payouts to
//! every holder), but the money and the position's rent only ever go to the holder.

use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};

use super::vault::pay_from_vault;
use crate::{error::AirbagError, events::*, state::*};

#[event_cpi]
#[derive(Accounts)]
pub struct PublicClaim<'info> {
    pub claimer: Signer<'info>,
    #[account(mut, has_one = vault)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, has_one = pool)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, has_one = market, has_one = holder, close = holder)]
    pub position: Box<Account<'info, Position>>,
    #[account(mut)]
    pub holder: SystemAccount<'info>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = holder)]
    pub holder_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_public_claim(ctx: Context<PublicClaim>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let params = ctx.accounts.pool.params;
    let status = ctx.accounts.market.status;
    let opens_at = status
        .claims_open_at(params.challenge_secs)
        .ok_or_else(|| error!(AirbagError::MarketNotResolved))?;
    require!(now >= opens_at, AirbagError::ClaimsNotOpen);

    // `released` is this position's part of the market's reserve and mark, which were
    // both set to the winning side's total shares at resolution. Paying `paid` and
    // releasing `released` returns any refund difference to the pool's free capital.
    let position = &ctx.accounts.position;
    let (paid, refunded, released) = match status {
        MarketStatus::ResolvedYes { touch_time, .. } => {
            let (paid, refunded) = position.yes_payout(touch_time, params.touch_buffer_secs)?;
            (paid, refunded, position.yes_shares)
        }
        MarketStatus::ResolvedNo { .. } => (position.no_shares, 0, position.no_shares),
        MarketStatus::Open => return err!(AirbagError::MarketNotResolved),
    };
    require!(paid <= released, AirbagError::InsufficientBacking);

    let market = &mut ctx.accounts.market;
    let (old_reserved, old_marked) = (market.reserved, market.marked);
    market.reserved = market.reserved.checked_sub(released).ok_or(AirbagError::MathOverflow)?;
    market.marked = market.marked.checked_sub(released).ok_or(AirbagError::MathOverflow)?;
    market.positions = market.positions.checked_sub(1).ok_or(AirbagError::MathOverflow)?;
    let (new_reserved, new_marked) = (market.reserved, market.marked);
    ctx.accounts.pool.rebase_market(old_reserved, new_reserved, old_marked, new_marked)?;

    pay_from_vault(&ctx.accounts.pool, &ctx.accounts.vault, &ctx.accounts.holder_usdc, paid)?;
    ctx.accounts.vault.reload()?;
    ctx.accounts.pool.assert_fully_backed(ctx.accounts.vault.amount)?;

    let event = Claimed {
        market: ctx.accounts.market.key(),
        holder: ctx.accounts.holder.key(),
        claimed_by: ctx.accounts.claimer.key(),
        paid,
        refunded,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}
