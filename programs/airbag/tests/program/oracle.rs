//! Every way a price account can lie, and the check that catches it.

use airbag::{
    constants::PYTH_RECEIVER_ID,
    error::AirbagError,
    state::{Direction, Side},
};
use anchor_lang::prelude::Pubkey;

use crate::harness::*;

/// An open Down market at $60 with one Yes holder, and a keeper with a USDC account.
fn setup() -> (Env, Pubkey, User) {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(1_000 * USD);
    env.price_now(dollars(65.92));
    let (level, deadline) = (dollars(60.00), T0 + 3_600);
    assert_ok(&env.create_market(&trader, level, deadline, Direction::Down));
    let market = env.market_address(level, deadline, Direction::Down);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 100 * USD, u64::MAX));
    env.advance(60);
    let keeper = env.user(0);
    (env, market, keeper)
}

/// A touching price ($59.50), published now, with one byte-level change applied.
fn touching(env: &Env, change: impl FnOnce(&mut Vec<u8>)) -> Vec<u8> {
    let mut data = price_update_bytes(dollars(59.50), 1_000_000, env.now);
    change(&mut data);
    data
}

fn settle_with_raw(env: &mut Env, market: &Pubkey, keeper: &User, owner: Pubkey, data: Vec<u8>) -> TxResult {
    let account = unique();
    env.set_raw(account, owner, data);
    env.settle_touch_with(keeper, market, account)
}

#[test]
fn rejects_a_price_account_not_owned_by_pyth() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |_| {});
    // Byte-for-byte a valid update, but written by some other program.
    let r = settle_with_raw(&mut env, &market, &keeper, airbag::ID, data);
    assert_error(&r, AirbagError::PriceNotPyth);
}

#[test]
fn rejects_other_pyth_account_types() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |d| d[0] ^= 0xff);
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceWrongType);
}

#[test]
fn rejects_partially_verified_prices() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |d| d[40] = 0);
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceNotFullyVerified);
}

#[test]
fn rejects_another_feed() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |d| d[41] ^= 1);
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceWrongFeed);
}

#[test]
fn rejects_another_exponent() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |d| d[89..93].copy_from_slice(&(-6i32).to_le_bytes()));
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceWrongExponent);
}

#[test]
fn rejects_a_wide_confidence_interval() {
    let (mut env, market, keeper) = setup();
    // 2% of the price; the pool accepts at most 1%.
    let conf = (dollars(59.50) / 50) as u64;
    let data = touching(&env, |d| d[81..89].copy_from_slice(&conf.to_le_bytes()));
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceConfidenceTooWide);
}

#[test]
fn rejects_non_positive_prices() {
    let (mut env, market, keeper) = setup();
    let data = touching(&env, |d| d[73..81].copy_from_slice(&0i64.to_le_bytes()));
    let r = settle_with_raw(&mut env, &market, &keeper, PYTH_RECEIVER_ID, data);
    assert_error(&r, AirbagError::PriceNotPositive);
}

#[test]
fn rejects_a_price_that_has_not_reached_the_level() {
    let (mut env, market, keeper) = setup();
    env.price_now(dollars(60.01));
    assert_error(&env.settle_touch(&keeper, &market), AirbagError::NotTouched);
}

#[test]
fn rejects_touches_published_outside_the_market_window() {
    let (mut env, market, keeper) = setup();
    let m = env.market_state(&market);
    let account = unique();

    // Before the market opened: a touch nobody could have bet on.
    env.post_price(account, dollars(59.0), 1_000_000, m.opened_at - 1);
    assert_error(&env.settle_touch_with(&keeper, &market, account), AirbagError::TouchOutsideWindow);

    // After the deadline, even when it lands inside the grace period.
    env.set_time(m.deadline + 30);
    env.post_price(account, dollars(59.0), 1_000_000, m.deadline + 1);
    assert_error(&env.settle_touch_with(&keeper, &market, account), AirbagError::TouchOutsideWindow);

    // A proof published at the deadline itself still counts.
    env.post_price(account, dollars(59.0), 1_000_000, m.deadline);
    assert_ok(&env.settle_touch_with(&keeper, &market, account));
}

#[test]
fn buys_need_a_fresh_price_on_the_untouched_side() {
    let (mut env, market, _) = setup();
    let trader = env.user(1_000 * USD);
    let stale = env.now - 61;
    let price_account = env.price;
    env.post_price(price_account, dollars(65.0), 1_000_000, stale);
    assert_error(&env.buy(&trader, &market, Side::Yes, 10 * USD, u64::MAX), AirbagError::PriceStale);

    env.price_now(dollars(60.00));
    assert_error(&env.buy(&trader, &market, Side::Yes, 10 * USD, u64::MAX), AirbagError::LevelAlreadyTouched);
}

#[test]
fn market_creation_checks_level_deadline_and_direction() {
    let mut env = Env::new();
    let user = env.user(0);
    env.price_now(dollars(65.92));
    let deadline = T0 + 3_600;

    // The direction must match the price's side of the level.
    assert_error(&env.create_market(&user, dollars(70.0), deadline, Direction::Down), AirbagError::WrongDirection);
    // Levels sit on the asset's $0.01 grid.
    assert_error(&env.create_market(&user, dollars(70.0) + 1, deadline, Direction::Up), AirbagError::LevelOffGrid);
    // Deadlines sit on the 5-minute grid, 5 minutes to 7 days out.
    assert_error(&env.create_market(&user, dollars(70.0), deadline + 1, Direction::Up), AirbagError::DeadlineOutOfRange);
    assert_error(&env.create_market(&user, dollars(70.0), T0, Direction::Up), AirbagError::DeadlineOutOfRange);
    assert_error(&env.create_market(&user, dollars(70.0), T0 + 8 * 86_400, Direction::Up), AirbagError::DeadlineOutOfRange);
    // A level the price already sits on is touched before the market exists.
    env.price_now(dollars(70.0));
    assert_error(&env.create_market(&user, dollars(70.0), deadline, Direction::Up), AirbagError::LevelAlreadyTouched);
}
