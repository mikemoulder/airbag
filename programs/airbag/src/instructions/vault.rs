//! Moving USDC in and out of the pool's vault.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, TokenAccount, Transfer};

use crate::{constants::POOL_SEED, state::Pool};

/// Pays `amount` from the vault to `destination`, signed by the pool's PDA.
pub fn pay_from_vault<'info>(
    pool: &Account<'info, Pool>,
    vault: &Account<'info, TokenAccount>,
    destination: &Account<'info, TokenAccount>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bump = [pool.bump];
    let seeds: [&[u8]; 3] = [POOL_SEED, pool.usdc_mint.as_ref(), &bump];
    token::transfer(
        CpiContext::new_with_signer(
            token::ID,
            Transfer {
                from: vault.to_account_info(),
                to: destination.to_account_info(),
                authority: pool.to_account_info(),
            },
            &[&seeds[..]],
        ),
        amount,
    )
}

/// Moves `amount` from a user's token account into the vault, signed by the user.
pub fn collect_into_vault<'info>(
    source: &Account<'info, TokenAccount>,
    vault: &Account<'info, TokenAccount>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer(
        CpiContext::new(
            token::ID,
            Transfer {
                from: source.to_account_info(),
                to: vault.to_account_info(),
                authority: authority.to_account_info(),
            },
        ),
        amount,
    )
}
