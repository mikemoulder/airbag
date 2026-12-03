//! Liquidity providers fund the pool and share its result.
//!
//! Shares are priced at net asset value (vault minus open positions at model value),
//! with the ERC-4626 virtual offset against share-inflation attacks. Withdrawals can
//! only take money that no outcome needs.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount};

use super::vault::{collect_into_vault, pay_from_vault};
use crate::{constants::*, error::AirbagError, events::*, state::*};

#[event_cpi]
#[derive(Accounts)]
pub struct LpDeposit<'info> {
    pub provider: Signer<'info>,
    #[account(mut, has_one = vault, has_one = share_mint)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = provider)]
    pub provider_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = share_mint, token::authority = provider)]
    pub provider_shares: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Shares for `amount` at the current NAV, rounded down (in the pool's favour):
/// amount x (supply + virtual shares) / (nav + virtual assets).
pub fn shares_for_deposit(amount: u64, supply: u64, nav: u64) -> Result<u64> {
    let shares = amount as u128 * (supply as u128 + LP_VIRTUAL_SHARES as u128)
        / (nav as u128 + LP_VIRTUAL_ASSETS as u128);
    u64::try_from(shares).map_err(|_| error!(AirbagError::MathOverflow))
}

/// USDC for `shares` at the current NAV, rounded down (in the pool's favour):
/// shares x (nav + virtual assets) / (supply + virtual shares). Never more than `nav`.
pub fn usdc_for_shares(shares: u64, supply: u64, nav: u64) -> Result<u64> {
    let usdc = shares as u128 * (nav as u128 + LP_VIRTUAL_ASSETS as u128)
        / (supply as u128 + LP_VIRTUAL_SHARES as u128);
    u64::try_from(usdc).map_err(|_| error!(AirbagError::MathOverflow))
}

pub fn handle_lp_deposit(ctx: Context<LpDeposit>, amount: u64) -> Result<()> {
    require!(amount > 0, AirbagError::ZeroAmount);
    let a = &ctx.accounts;
    let nav = a.pool.net_asset_value(a.vault.amount);
    let supply = a.share_mint.supply;
    require!(supply == 0 || nav > 0, AirbagError::PoolNavZero);
    let shares = shares_for_deposit(amount, supply, nav)?;
    require!(shares > 0, AirbagError::ZeroAmount);

    collect_into_vault(&a.provider_usdc, &a.vault, &a.provider, amount)?;
    let bump = [a.pool.bump];
    let seeds: [&[u8]; 3] = [POOL_SEED, a.pool.usdc_mint.as_ref(), &bump];
    token::mint_to(
        CpiContext::new_with_signer(
            token::ID,
            MintTo {
                mint: a.share_mint.to_account_info(),
                to: a.provider_shares.to_account_info(),
                authority: a.pool.to_account_info(),
            },
            &[&seeds[..]],
        ),
        shares,
    )?;

    let event = LiquidityAdded {
        provider: ctx.accounts.provider.key(),
        amount,
        shares,
        nav_before: nav,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}

#[event_cpi]
#[derive(Accounts)]
pub struct LpWithdraw<'info> {
    pub provider: Signer<'info>,
    #[account(mut, has_one = vault, has_one = share_mint)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub share_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = pool.usdc_mint, token::authority = provider)]
    pub provider_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = share_mint, token::authority = provider)]
    pub provider_shares: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_lp_withdraw(ctx: Context<LpWithdraw>, shares: u64) -> Result<()> {
    require!(shares > 0, AirbagError::ZeroAmount);
    let nav = ctx.accounts.pool.net_asset_value(ctx.accounts.vault.amount);
    let amount = usdc_for_shares(shares, ctx.accounts.share_mint.supply, nav)?;
    require!(amount > 0, AirbagError::ZeroAmount);
    require!(
        amount <= ctx.accounts.pool.free_capital(ctx.accounts.vault.amount),
        AirbagError::WithdrawExceedsFree
    );

    token::burn(
        CpiContext::new(
            token::ID,
            Burn {
                mint: ctx.accounts.share_mint.to_account_info(),
                from: ctx.accounts.provider_shares.to_account_info(),
                authority: ctx.accounts.provider.to_account_info(),
            },
        ),
        shares,
    )?;
    pay_from_vault(&ctx.accounts.pool, &ctx.accounts.vault, &ctx.accounts.provider_usdc, amount)?;
    ctx.accounts.vault.reload()?;
    ctx.accounts.pool.assert_fully_backed(ctx.accounts.vault.amount)?;

    let event = LiquidityRemoved {
        provider: ctx.accounts.provider.key(),
        amount,
        shares,
        nav_before: nav,
        seq: ctx.accounts.pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}
