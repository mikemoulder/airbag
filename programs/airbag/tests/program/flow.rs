//! The demo path, end to end: fund the pool, protect a long, the price touches the
//! liquidation level, the touch is proven with a Pyth price, and the payout lands.

use airbag::{
    error::AirbagError,
    state::{Direction, MarketStatus, Side},
};

use crate::harness::*;

#[test]
fn protect_pays_out_when_the_liquidation_level_is_touched() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(1_000 * USD);
    let keeper = env.user(0);

    // A SOL long at $65.92 with its liquidation price at $60.00, covered for 24 hours.
    let spot = dollars(65.92);
    let level = dollars(60.00);
    let deadline = T0 + 86_400;
    env.price_now(spot);
    assert_ok(&env.create_market(&trader, level, deadline, Direction::Down));
    let market = env.market_address(level, deadline, Direction::Down);
    let position = env.position_address(&market, &trader.pubkey());

    // $1,000 of cover. The program prices it with the same math crate the test uses.
    let shares = 1_000 * USD;
    let cost = env.expected_cost(spot, level, deadline, Side::Yes, shares, false);
    let meta = assert_ok(&env.buy(&trader, &market, Side::Yes, shares, cost)).clone();
    println!("open position + buy: {} compute units, cost {cost} for {shares} shares", meta.compute_units_consumed);
    assert_eq!(env.balance(&trader.usdc), 1_000 * USD - cost);

    let m = env.market_state(&market);
    assert_eq!((m.yes_shares, m.yes_premiums, m.reserved), (shares, cost, shares));
    assert_eq!(env.pool_state().reserved, shares);

    // Ten minutes later SOL trades through $60.00 and the keeper proves it.
    env.advance(600);
    env.price_now(dollars(59.99));
    let meta = assert_ok(&env.settle_touch(&keeper, &market)).clone();
    println!("settle touch: {} compute units", meta.compute_units_consumed);
    match env.market_state(&market).status {
        MarketStatus::ResolvedYes { touch_time, price, prover, .. } => {
            assert_eq!(touch_time, env.now);
            assert_eq!(price, dollars(59.99));
            assert_eq!(prover, keeper.pubkey());
        }
        other => panic!("expected ResolvedYes, got {other:?}"),
    }
    let tip = env.balance(&keeper.usdc);
    assert_eq!(tip, 100_000, "default tip is $0.10");

    // Claims wait for the challenge window, then anyone can push the payout.
    assert_error(&env.claim(&trader, &market), AirbagError::ClaimsNotOpen);
    env.advance(30);
    let meta = assert_ok(&env.claim_for(&keeper, &trader, &market)).clone();
    println!("claim: {} compute units", meta.compute_units_consumed);
    assert_eq!(env.balance(&trader.usdc), 1_000 * USD - cost + shares);
    assert!(env.position_state(&position).is_none(), "position closed, rent returned");

    let pool = env.pool_state();
    assert_eq!((pool.reserved, pool.marked_liabilities, pool.open_markets), (0, 0, 0));
    assert_eq!(env.vault_balance(), 100_000 * USD + cost - shares - tip);
}

#[test]
fn no_pays_out_when_the_deadline_passes_untouched() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let yes_buyer = env.user(1_000 * USD);
    let no_buyer = env.user(1_000 * USD);
    let keeper = env.user(0);

    let spot = dollars(65.92);
    let level = dollars(70.00);
    let deadline = T0 + 3_600;
    env.price_now(spot);
    assert_ok(&env.create_market(&keeper, level, deadline, Direction::Up));
    let market = env.market_address(level, deadline, Direction::Up);

    let yes_cost = env.expected_cost(spot, level, deadline, Side::Yes, 300 * USD, false);
    let no_cost = env.expected_cost(spot, level, deadline, Side::No, 500 * USD, false);
    assert_ok(&env.buy(&yes_buyer, &market, Side::Yes, 300 * USD, yes_cost));
    assert_ok(&env.buy(&no_buyer, &market, Side::No, 500 * USD, no_cost));
    assert_eq!(env.market_state(&market).reserved, 500 * USD, "reserve covers the worse outcome");

    // Not before the deadline plus the grace period.
    env.set_time(deadline + 60);
    assert_error(&env.settle_no(&keeper, &market), AirbagError::TooEarlyToResolve);
    env.set_time(deadline + 121);
    assert_ok(&env.settle_no(&keeper, &market));
    assert_eq!(env.market_state(&market).reserved, 500 * USD);

    // No resolutions pay at once; the Yes side closes with nothing.
    assert_ok(&env.claim(&no_buyer, &market));
    assert_ok(&env.claim(&yes_buyer, &market));
    assert_eq!(env.balance(&no_buyer.usdc), 1_000 * USD - no_cost + 500 * USD);
    assert_eq!(env.balance(&yes_buyer.usdc), 1_000 * USD - yes_cost);
    assert_eq!(env.pool_state().reserved, 0);
    assert_error(&env.settle_no(&keeper, &market), AirbagError::MarketNotOpen);
}

#[test]
fn faucet_hands_out_test_usdc_up_to_its_limit() {
    let mut env = Env::new();
    let user = env.user(0);
    assert_ok(&env.faucet(&user, 10_000 * USD));
    assert_eq!(env.balance(&user.usdc), 10_000 * USD);
    assert_error(&env.faucet(&user, 10_000 * USD + 1), AirbagError::FaucetLimit);
    assert_error(&env.faucet(&user, 0), AirbagError::ZeroAmount);
}

#[test]
fn lp_shares_are_priced_at_net_asset_value() {
    let mut env = Env::new();
    let (first, first_shares) = env.fund_pool(10_000 * USD);
    assert_eq!(env.balance(&first_shares), 10_000 * USD * 1_000, "first deposit: 1,000 share units per USDC unit");

    // A sale raises NAV by the margin over the model's expected payout.
    let trader = env.user(5_000 * USD);
    let spot = dollars(65.92);
    let (level, deadline) = (dollars(62.00), T0 + 7_200);
    env.price_now(spot);
    assert_ok(&env.create_market(&trader, level, deadline, Direction::Down));
    let market = env.market_address(level, deadline, Direction::Down);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 500 * USD, u64::MAX));
    let pool = env.pool_state();
    let nav = env.vault_balance() - pool.marked_liabilities;
    assert!(nav > 10_000 * USD, "NAV {nav} includes the expected margin");

    // A second LP deposits at that NAV and gets proportionally fewer shares.
    let second = env.user(10_000 * USD);
    let second_shares = env.shares_account(&second);
    assert_ok(&env.deposit(&second, second_shares, 10_000 * USD));
    let minted = env.balance(&second_shares);
    let supply = (10_000 * USD * 1_000) as u128;
    let expected = (10_000 * USD) as u128 * (supply + 1_000) / (nav as u128 + 1);
    assert_eq!(minted as u128, expected);
    assert!((minted as u128) < supply);

    // Withdrawing returns the shares' NAV, from free capital only.
    let before = env.balance(&first.usdc);
    assert_ok(&env.withdraw(&first, first_shares, 1_000 * USD * 1_000));
    assert!(env.balance(&first.usdc) - before > 1_000 * USD - 1);
}
