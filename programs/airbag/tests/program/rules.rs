//! The rules that keep the pool solvent and the game fair.

use airbag::{
    error::AirbagError,
    state::{Direction, MarketStatus, OperatingState, Side},
};
use anchor_lang::prelude::Pubkey;

use crate::harness::*;

/// A Down market at `level`, `hours` long, created at the current price.
fn down_market(env: &mut Env, creator: &User, level: f64, hours: i64) -> Pubkey {
    let (level, deadline) = (dollars(level), T0 + hours * 3_600);
    assert_ok(&env.create_market(creator, level, deadline, Direction::Down));
    env.market_address(level, deadline, Direction::Down)
}

fn paid_by_claim(env: &mut Env, holder: &User, market: &Pubkey) -> u64 {
    let before = env.balance(&holder.usdc);
    assert_ok(&env.claim(holder, market));
    env.balance(&holder.usdc) - before
}

#[test]
fn yes_lots_bought_inside_the_buffer_are_refunded_at_cost() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(10_000 * USD);
    let keeper = env.user(0);
    env.price_now(dollars(61.00));
    let market = down_market(&mut env, &trader, 60.00, 24);

    // Lot A, bought well before the touch.
    assert_ok(&env.buy(&trader, &market, Side::Yes, 100 * USD, u64::MAX));
    env.advance(100);
    env.price_now(dollars(60.60));
    // Lot B, bought two seconds before the touch is published.
    let before = env.balance(&trader.usdc);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 200 * USD, u64::MAX));
    let cost_b = before - env.balance(&trader.usdc);

    let touch = unique();
    env.post_price(touch, dollars(59.99), 1_000_000, env.now + 2);
    env.advance(3);
    assert_ok(&env.settle_touch_with(&keeper, &market, touch));
    env.advance(30);

    // A pays its shares; B, inside the 5 s buffer, gets exactly its cost back.
    assert_eq!(paid_by_claim(&mut env, &trader, &market), 100 * USD + cost_b);
    assert_eq!(env.pool_state().reserved, 0, "the unpaid part of B's reserve is released");
}

#[test]
fn the_earliest_proven_touch_wins() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let buyer = env.user(10_000 * USD);
    let keeper = env.user(0);
    env.price_now(dollars(61.00));
    let market = down_market(&mut env, &buyer, 60.00, 24);

    // SOL dips through $60 at T0+50, then recovers.
    let early = unique();
    env.post_price(early, dollars(59.95), 1_000_000, T0 + 50);
    // Someone who saw the dip buys Yes at T0+100, from a recovered price.
    env.set_time(T0 + 100);
    env.price_now(dollars(60.80));
    let before = env.balance(&buyer.usdc);
    assert_ok(&env.buy(&buyer, &market, Side::Yes, 1_000 * USD, u64::MAX));
    let cost = before - env.balance(&buyer.usdc);

    // It touches again at T0+200, and the buyer proves only that later touch.
    env.set_time(T0 + 200);
    let late = unique();
    env.post_price(late, dollars(59.90), 1_000_000, T0 + 200);
    assert_ok(&env.settle_touch_with(&buyer, &market, late));

    // Inside the challenge window, a proof that is not earlier changes nothing...
    env.advance(10);
    assert_error(&env.settle_touch_with(&keeper, &market, late), AirbagError::ProofNotEarlier);
    // ...and the earlier dip replaces it.
    assert_ok(&env.settle_touch_with(&keeper, &market, early));
    match env.market_state(&market).status {
        MarketStatus::ResolvedYes { touch_time, resolved_at, prover, .. } => {
            assert_eq!((touch_time, resolved_at, prover), (T0 + 50, T0 + 200, keeper.pubkey()));
        }
        other => panic!("expected ResolvedYes, got {other:?}"),
    }

    // The window closes 30 s after the first proof, whatever happens inside it.
    env.advance(30);
    let earliest = unique();
    env.post_price(earliest, dollars(59.0), 1_000_000, T0 + 20);
    assert_error(&env.settle_touch_with(&keeper, &market, earliest), AirbagError::ChallengeClosed);

    // The buyer bought after the proven touch: refunded at cost, no profit from hindsight.
    assert_eq!(paid_by_claim(&mut env, &buyer, &market), cost);
}

#[test]
fn pausing_stops_new_risk_but_never_payouts() {
    let mut env = Env::new();
    let (lp, lp_shares) = env.fund_pool(100_000 * USD);
    let trader = env.user(1_000 * USD);
    let keeper = env.user(0);
    env.price_now(dollars(61.00));
    let market = down_market(&mut env, &trader, 60.00, 24);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 100 * USD, u64::MAX));

    assert_ok(&env.set_operating_state(OperatingState::BuysPaused));
    assert_error(&env.buy(&trader, &market, Side::Yes, 100 * USD, u64::MAX), AirbagError::BuysPaused);
    assert_error(
        &env.create_market(&trader, dollars(58.00), T0 + 3_600, Direction::Down),
        AirbagError::BuysPaused,
    );

    // Settlement, claims and withdrawals all still work while paused.
    env.advance(60);
    env.price_now(dollars(59.50));
    assert_ok(&env.settle_touch(&keeper, &market));
    env.advance(30);
    assert_eq!(paid_by_claim(&mut env, &trader, &market), 100 * USD);
    let some = env.balance(&lp_shares) / 100;
    assert_ok(&env.withdraw(&lp, lp_shares, some));
    assert_ok(&env.set_operating_state(OperatingState::Active));
}

#[test]
fn withdrawals_never_touch_money_backing_an_outcome() {
    let mut env = Env::new();
    let (lp, lp_shares) = env.fund_pool(10_000 * USD);
    let trader = env.user(1_000 * USD);
    env.price_now(dollars(65.92));
    let market = down_market(&mut env, &trader, 64.00, 24);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 900 * USD, u64::MAX));

    // The LP's shares are worth NAV, but only free capital may leave.
    let all = env.balance(&lp_shares);
    assert_error(&env.withdraw(&lp, lp_shares, all), AirbagError::WithdrawExceedsFree);
    assert_ok(&env.withdraw(&lp, lp_shares, all / 10 * 9));
    let pool = env.pool_state();
    assert!(env.vault_balance() >= pool.reserved);
    assert_eq!(pool.reserved, 900 * USD);
}

#[test]
fn yes_is_not_sold_when_a_touch_is_all_but_certain() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(1_000 * USD);
    env.price_now(dollars(60.05));
    let market = down_market(&mut env, &trader, 60.00, 24);
    assert_error(&env.buy(&trader, &market, Side::Yes, 10 * USD, u64::MAX), AirbagError::YesNotOffered);
    // No is still sold there, at its fair price plus margin.
    assert_ok(&env.buy(&trader, &market, Side::No, 10 * USD, u64::MAX));
}

#[test]
fn one_market_cannot_risk_more_than_its_share_of_the_pool() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let whale = env.user(100_000 * USD);
    env.price_now(dollars(65.92));
    // Far below the price, an hour long: Yes is nearly free, and nearly all loss.
    let market = down_market(&mut env, &whale, 50.00, 1);
    assert_error(
        &env.buy(&whale, &market, Side::Yes, 10_500 * USD, u64::MAX),
        AirbagError::MarketCapExceeded,
    );
    assert_ok(&env.buy(&whale, &market, Side::Yes, 9_000 * USD, u64::MAX));
}

#[test]
fn slippage_limit_is_exact() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(1_000 * USD);
    let spot = dollars(65.92);
    env.price_now(spot);
    let market = down_market(&mut env, &trader, 62.00, 24);
    let cost = env.expected_cost(spot, dollars(62.00), T0 + 86_400, Side::Yes, 100 * USD, false);
    assert_error(&env.buy(&trader, &market, Side::Yes, 100 * USD, cost - 1), AirbagError::SlippageExceeded);
    assert_ok(&env.buy(&trader, &market, Side::Yes, 100 * USD, cost));
}

#[test]
fn busy_levels_charge_the_higher_margin_for_yes_only() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let trader = env.user(10_000 * USD);
    let spot = dollars(65.92);
    let (level, deadline) = (dollars(55.00), T0 + 7 * 86_400);
    env.price_now(spot);
    assert_ok(&env.create_market(&trader, level, deadline, Direction::Down));
    let market = env.market_address(level, deadline, Direction::Down);

    let spend = |env: &mut Env, side, shares| {
        let before = env.balance(&trader.usdc);
        assert_ok(&env.buy(&trader, &market, side, shares, u64::MAX));
        before - env.balance(&trader.usdc)
    };
    // 6,000 Yes shares: the level was quiet before this buy.
    let quiet = spend(&mut env, Side::Yes, 6_000 * USD);
    assert_eq!(quiet, env.expected_cost(spot, level, deadline, Side::Yes, 6_000 * USD, false));
    // Now its Yes payouts exceed 5% of the pool: the next Yes pays the busy margin.
    let busy = spend(&mut env, Side::Yes, 100 * USD);
    assert_eq!(busy, env.expected_cost(spot, level, deadline, Side::Yes, 100 * USD, true));
    assert!(busy > env.expected_cost(spot, level, deadline, Side::Yes, 100 * USD, false));
    // No offsets the pool's risk, so it never pays the busy margin.
    let no = spend(&mut env, Side::No, 100 * USD);
    assert_eq!(no, env.expected_cost(spot, level, deadline, Side::No, 100 * USD, false));
}

#[test]
fn settling_an_unbacked_market_pays_no_tip() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let farmer = env.user(0);
    env.price_now(dollars(61.00));
    let market = down_market(&mut env, &farmer, 60.00, 1);
    env.advance(60);
    env.price_now(dollars(59.00));
    assert_ok(&env.settle_touch(&farmer, &market));
    assert_eq!(env.balance(&farmer.usdc), 0, "tips never exceed what the market paid in");
}

#[test]
fn only_the_risk_authority_moves_volatility_and_only_within_bounds() {
    let mut env = Env::new();
    let stranger = env.user(0);
    let admin = env.admin.insecure_clone();
    assert_error(&env.set_volatility(&stranger.key, 9_000), AirbagError::NotRiskAuthority);
    assert_error(&env.set_volatility(&admin, 100), AirbagError::VolatilityOutOfBounds);
    assert_ok(&env.set_volatility(&admin, 9_000));
    let asset: airbag::state::Asset = env.account(&env.asset).unwrap();
    assert_eq!(asset.sigma_bps, 9_000);
}

#[test]
fn only_the_pool_authority_can_pause() {
    let mut env = Env::new();
    let stranger = env.user(0);
    let ix = env.ix(
        airbag::accounts::AdminSetOperatingState {
            authority: stranger.pubkey(),
            pool: env.pool,
            event_authority: event_authority(),
            program: airbag::ID,
        },
        airbag::instruction::AdminSetOperatingState { operating_state: OperatingState::BuysPaused },
    );
    assert_error(&env.send(&[ix], &[&stranger.key]), AirbagError::NotPoolAuthority);
}

#[test]
fn a_position_only_takes_buys_from_its_holder() {
    let mut env = Env::new();
    env.fund_pool(100_000 * USD);
    let holder = env.user(1_000 * USD);
    let intruder = env.user(1_000 * USD);
    env.price_now(dollars(65.92));
    let market = down_market(&mut env, &holder, 62.00, 24);
    assert_ok(&env.open_position(&holder, &market));
    let position = env.position_address(&market, &holder.pubkey());
    let price = env.price;
    let ix = env.ix_buy(&intruder, &market, &position, price, Side::Yes, 10 * USD, u64::MAX);
    assert_error(&env.send(&[ix], &[&intruder.key]), AirbagError::NotPositionHolder);
    assert_error(&env.claim(&holder, &market), AirbagError::MarketNotResolved);
}

#[test]
fn a_donation_cannot_dilute_the_next_depositor() {
    let mut env = Env::new();
    let attacker = env.user(1);
    let attacker_shares = env.shares_account(&attacker);
    assert_ok(&env.deposit(&attacker, attacker_shares, 1));

    // The attacker donates $10,000 straight into the vault to inflate the share price.
    let vault = env.vault;
    let mut account = env.svm.get_account(&vault).unwrap();
    let amount = u64::from_le_bytes(account.data[64..72].try_into().unwrap()) + 10_000 * USD;
    account.data[64..72].copy_from_slice(&amount.to_le_bytes());
    env.svm.set_account(vault, account).unwrap();

    let victim = env.user(5_000 * USD);
    let victim_shares = env.shares_account(&victim);
    assert_ok(&env.deposit(&victim, victim_shares, 5_000 * USD));
    let shares = env.balance(&victim_shares) as u128;
    let supply = shares + env.balance(&attacker_shares) as u128;
    let nav = env.vault_balance() as u128;
    let worth = shares * (nav + 1) / (supply + 1_000);
    assert!(worth * 1_000 >= 5_000 * USD as u128 * 999, "victim keeps 99.9%: worth {worth}");
}
