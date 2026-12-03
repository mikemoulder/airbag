//! Markets are created on demand: any level on the asset's tick grid, any deadline on
//! the 5-minute grid. The address is derived from the question, so one question has
//! one market and every buyer of it shares one pool of liquidity.

use anchor_lang::prelude::*;

use crate::{constants::*, error::AirbagError, events::*, pyth::VerifiedPrice, state::*};

#[event_cpi]
#[derive(Accounts)]
#[instruction(level: i64, deadline: i64, direction: Direction)]
pub struct UserCreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(mut)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(has_one = pool)]
    pub asset: Box<Account<'info, Asset>>,
    /// CHECK: a Pyth PriceUpdateV2, verified by `VerifiedPrice::load`: owner, type,
    /// full verification, then feed, exponent, confidence and age.
    pub price_update: UncheckedAccount<'info>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [
            MARKET_SEED,
            asset.key().as_ref(),
            &level.to_le_bytes(),
            &deadline.to_le_bytes(),
            &[direction.seed()],
        ],
        bump
    )]
    pub market: Box<Account<'info, Market>>,
    pub system_program: Program<'info, System>,
}

pub fn handle_user_create_market(
    ctx: Context<UserCreateMarket>,
    level: i64,
    deadline: i64,
    direction: Direction,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let pool = &ctx.accounts.pool;
    let asset = &ctx.accounts.asset;
    require!(pool.operating_state == OperatingState::Active, AirbagError::BuysPaused);
    require!(asset.enabled, AirbagError::AssetDisabled);
    require!(
        level > 0 && level as u64 % asset.level_tick == 0,
        AirbagError::LevelOffGrid
    );
    require!(
        deadline % DEADLINE_GRID_SECS == 0
            && deadline - now >= MIN_MARKET_SECS
            && deadline - now <= MAX_MARKET_SECS,
        AirbagError::DeadlineOutOfRange
    );

    let price = VerifiedPrice::load(&ctx.accounts.price_update)?;
    price.check_for_asset(asset, pool.params.max_conf_bps)?;
    price.check_fresh(now, pool.params.max_price_age_secs)?;
    match Direction::between(price.price, level) {
        None => return err!(AirbagError::LevelAlreadyTouched),
        Some(side) => require!(side == direction, AirbagError::WrongDirection),
    }

    let market_key = ctx.accounts.market.key();
    ctx.accounts.market.set_inner(Market {
        pool: pool.key(),
        asset: asset.key(),
        feed_id: asset.feed_id,
        level,
        direction,
        deadline,
        opened_at: now,
        creator: ctx.accounts.creator.key(),
        yes_shares: 0,
        no_shares: 0,
        yes_premiums: 0,
        no_premiums: 0,
        reserved: 0,
        marked: 0,
        positions: 0,
        bump: ctx.bumps.market,
        _padding: [0; 32],
        status: MarketStatus::Open,
    });

    let pool = &mut ctx.accounts.pool;
    pool.open_markets = pool.open_markets.checked_add(1).ok_or(AirbagError::MathOverflow)?;
    let event = MarketCreated {
        market: market_key,
        asset: ctx.accounts.asset.key(),
        level,
        direction,
        deadline,
        price_at_open: price.price,
        creator: ctx.accounts.creator.key(),
        seq: pool.next_event_seq(),
    };
    emit_cpi!(event);
    Ok(())
}

#[derive(Accounts)]
pub struct UserOpenPosition<'info> {
    #[account(mut)]
    pub holder: Signer<'info>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init,
        payer = holder,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), holder.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, Position>>,
    pub system_program: Program<'info, System>,
}

/// Opens the holder's position account in a market. Clients send it in the same
/// transaction as the first buy; the rent comes back when the position is claimed.
pub fn handle_user_open_position(ctx: Context<UserOpenPosition>) -> Result<()> {
    require!(ctx.accounts.market.is_open(), AirbagError::MarketNotOpen);
    let market = &mut ctx.accounts.market;
    market.positions = market.positions.checked_add(1).ok_or(AirbagError::MathOverflow)?;
    ctx.accounts.position.set_inner(Position {
        market: market.key(),
        holder: ctx.accounts.holder.key(),
        yes_shares: 0,
        no_shares: 0,
        no_cost: 0,
        yes_lot_count: 0,
        bump: ctx.bumps.position,
        yes_lots: [YesLot::default(); MAX_YES_LOTS],
    });
    Ok(())
}
