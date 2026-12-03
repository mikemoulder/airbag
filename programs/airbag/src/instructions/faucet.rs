//! Test USDC for devnet. The mint is a program address that is its own mint authority,
//! so anyone can claim test money from the app without a server holding a key. A pool
//! on real USDC never references this mint, so the faucet cannot create value there.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount};

use crate::{constants::*, error::AirbagError};

#[derive(Accounts)]
pub struct DevnetInitTestUsdc<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        seeds = [TEST_USDC_SEED],
        bump,
        mint::decimals = USDC_DECIMALS,
        mint::authority = test_usdc_mint
    )]
    pub test_usdc_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_devnet_init_test_usdc(_ctx: Context<DevnetInitTestUsdc>) -> Result<()> {
    Ok(())
}

#[derive(Accounts)]
pub struct DevnetClaimTestUsdc<'info> {
    pub claimer: Signer<'info>,
    #[account(mut, seeds = [TEST_USDC_SEED], bump)]
    pub test_usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = test_usdc_mint, token::authority = claimer)]
    pub claimer_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_devnet_claim_test_usdc(ctx: Context<DevnetClaimTestUsdc>, amount: u64) -> Result<()> {
    require!(amount > 0, AirbagError::ZeroAmount);
    require!(amount <= FAUCET_MAX_PER_CALL, AirbagError::FaucetLimit);
    let bump = [ctx.bumps.test_usdc_mint];
    let seeds: [&[u8]; 2] = [TEST_USDC_SEED, &bump];
    token::mint_to(
        CpiContext::new_with_signer(
            token::ID,
            MintTo {
                mint: ctx.accounts.test_usdc_mint.to_account_info(),
                to: ctx.accounts.claimer_usdc.to_account_info(),
                authority: ctx.accounts.test_usdc_mint.to_account_info(),
            },
            &[&seeds[..]],
        ),
        amount,
    )
}
