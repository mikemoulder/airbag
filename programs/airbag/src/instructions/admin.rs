//! Pool setup and the authority's controls. None of these can move users' money.

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::{constants::*, error::AirbagError, events::*, state::*};

#[event_cpi]
#[derive(Accounts)]
pub struct AdminInitPool<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, usdc_mint.key().as_ref()],
        bump
    )]
    pub pool: Box<Account<'info, Pool>>,
    #[account(
        init,
        payer = authority,
        seeds = [VAULT_SEED, pool.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = pool
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = authority,
        seeds = [SHARE_MINT_SEED, pool.key().as_ref()],
        bump,
        mint::decimals = LP_SHARE_DECIMALS,
        mint::authority = pool
    )]
    pub share_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_admin_init_pool(
    ctx: Context<AdminInitPool>,
    params: PoolParams,
    risk_authority: Pubkey,
) -> Result<()> {
    params.validate()?;
    require!(ctx.accounts.usdc_mint.decimals == USDC_DECIMALS, AirbagError::InvalidParams);
    let event = {
        let pool = &mut ctx.accounts.pool;
        pool.set_inner(Pool {
            authority: ctx.accounts.authority.key(),
            risk_authority,
            usdc_mint: ctx.accounts.usdc_mint.key(),
            vault: ctx.accounts.vault.key(),
            share_mint: ctx.accounts.share_mint.key(),
            operating_state: OperatingState::Active,
            params,
            reserved: 0,
            marked_liabilities: 0,
            open_markets: 0,
            event_seq: 0,
            bump: ctx.bumps.pool,
            vault_bump: ctx.bumps.vault,
            share_mint_bump: ctx.bumps.share_mint,
            _padding: [0; 64],
        });
        PoolInitialized {
            pool: pool.key(),
            authority: pool.authority,
            usdc_mint: pool.usdc_mint,
            seq: pool.next_event_seq(),
        }
    };
    emit_cpi!(event);
    Ok(())
}

/// Arguments for listing a new price feed.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct AddAssetArgs {
    pub feed_id: [u8; 32],
    pub symbol: [u8; 8],
    pub exponent: i32,
    pub level_tick: u64,
    pub sigma_bps: u32,
    pub min_sigma_bps: u32,
    pub max_sigma_bps: u32,
}

#[derive(Accounts)]
#[instruction(args: AddAssetArgs)]
pub struct AdminAddAsset<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(has_one = authority @ AirbagError::NotPoolAuthority)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(
        init,
        payer = authority,
        space = 8 + Asset::INIT_SPACE,
        seeds = [ASSET_SEED, pool.key().as_ref(), args.feed_id.as_ref()],
        bump
    )]
    pub asset: Box<Account<'info, Asset>>,
    pub system_program: Program<'info, System>,
}

pub fn handle_admin_add_asset(ctx: Context<AdminAddAsset>, args: AddAssetArgs) -> Result<()> {
    require!(
        args.level_tick > 0
            && args.min_sigma_bps > 0
            && args.min_sigma_bps <= args.sigma_bps
            && args.sigma_bps <= args.max_sigma_bps
            && args.max_sigma_bps <= 50_000,
        AirbagError::InvalidParams
    );
    ctx.accounts.asset.set_inner(Asset {
        pool: ctx.accounts.pool.key(),
        feed_id: args.feed_id,
        symbol: args.symbol,
        exponent: args.exponent,
        level_tick: args.level_tick,
        sigma_bps: args.sigma_bps,
        min_sigma_bps: args.min_sigma_bps,
        max_sigma_bps: args.max_sigma_bps,
        sigma_updated_at: Clock::get()?.unix_timestamp,
        enabled: true,
        bump: ctx.bumps.asset,
        _padding: [0; 32],
    });
    Ok(())
}

#[derive(Accounts)]
pub struct AdminSetParams<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ AirbagError::NotPoolAuthority)]
    pub pool: Box<Account<'info, Pool>>,
}

pub fn handle_admin_set_params(ctx: Context<AdminSetParams>, params: PoolParams) -> Result<()> {
    params.validate()?;
    ctx.accounts.pool.params = params;
    Ok(())
}

#[event_cpi]
#[derive(Accounts)]
pub struct AdminSetOperatingState<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ AirbagError::NotPoolAuthority)]
    pub pool: Box<Account<'info, Pool>>,
}

pub fn handle_admin_set_operating_state(
    ctx: Context<AdminSetOperatingState>,
    operating_state: OperatingState,
) -> Result<()> {
    let event = {
        let pool = &mut ctx.accounts.pool;
        pool.operating_state = operating_state;
        PoolStateChanged { pool: pool.key(), operating_state, seq: pool.next_event_seq() }
    };
    emit_cpi!(event);
    Ok(())
}

#[derive(Accounts)]
pub struct AdminSetAsset<'info> {
    pub authority: Signer<'info>,
    #[account(has_one = authority @ AirbagError::NotPoolAuthority)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, has_one = pool)]
    pub asset: Box<Account<'info, Asset>>,
}

/// Enables or disables an asset and sets the bounds the risk authority must stay inside.
pub fn handle_admin_set_asset(
    ctx: Context<AdminSetAsset>,
    enabled: bool,
    min_sigma_bps: u32,
    max_sigma_bps: u32,
) -> Result<()> {
    let asset = &mut ctx.accounts.asset;
    require!(
        min_sigma_bps > 0 && min_sigma_bps <= max_sigma_bps && max_sigma_bps <= 50_000,
        AirbagError::InvalidParams
    );
    asset.enabled = enabled;
    asset.min_sigma_bps = min_sigma_bps;
    asset.max_sigma_bps = max_sigma_bps;
    asset.sigma_bps = asset.sigma_bps.clamp(min_sigma_bps, max_sigma_bps);
    Ok(())
}

#[event_cpi]
#[derive(Accounts)]
pub struct RiskSetVolatility<'info> {
    pub signer: Signer<'info>,
    #[account(
        mut,
        constraint = signer.key() == pool.risk_authority || signer.key() == pool.authority
            @ AirbagError::NotRiskAuthority
    )]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, has_one = pool)]
    pub asset: Box<Account<'info, Asset>>,
}

/// The keeper's one privilege: volatility, inside the authority's bounds.
pub fn handle_risk_set_volatility(ctx: Context<RiskSetVolatility>, sigma_bps: u32) -> Result<()> {
    let event = {
        let asset = &mut ctx.accounts.asset;
        require!(
            sigma_bps >= asset.min_sigma_bps && sigma_bps <= asset.max_sigma_bps,
            AirbagError::VolatilityOutOfBounds
        );
        asset.sigma_bps = sigma_bps;
        asset.sigma_updated_at = Clock::get()?.unix_timestamp;
        VolatilitySet {
            asset: asset.key(),
            sigma_bps,
            set_by: ctx.accounts.signer.key(),
            seq: ctx.accounts.pool.next_event_seq(),
        }
    };
    emit_cpi!(event);
    Ok(())
}
