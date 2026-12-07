# Airbag architecture

One Anchor program holds every rule that money depends on. A keeper process and a
Next.js app sit around it, and neither can move funds the program would not move for
anyone else.

## Summary

```text
Style:        one on-chain program, one keeper process, one web app. No database: state is on-chain
Stack:        Anchor 1.2.2 (Rust), @solana/kit 8 with transaction v1, Next.js, Node 22
Deploys:      3. Program on devnet, app on Vercel, keeper on an always-on server
Deployed at:  program 6yupBUCD1Qx1R6gvJaRYsiobvtQbNYNL9FquMSqhXmtT on devnet; keeper on our
              build server; app not yet
```

Three deploys instead of one, for two reasons. Settlement has to be verifiable by people
who do not trust us, so it lives on-chain. The keeper holds a price stream open for days,
which no serverless function can.

## Day-one spikes (Dec 3, 2026)

| Question | Answer |
|---|---|
| Can a devnet program read a verified Pyth price without paid access? | **Yes.** Pyth's receiver program (`rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`) is live on devnet. Its SOL/USD account `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` holds a fully Wormhole-verified price that Pyth refreshes about every 30 s (ages seen: 15 to 37 s). We decoded it byte for byte: discriminator, `Full` verification, feed id, price, confidence, publish time |
| Can the keeper stream every Pyth update? | **Only with a key.** Hermes answers 401 without one since Pyth's Aug 26, 2026 upgrade. A free trial key comes from app.pyth.com |
| Can we read real Phoenix positions? | **Yes.** `GET /v1/users/{wallet}/positions?traderPdaIndex=0&status=open` returns open positions for live mainnet traders, with CORS open |
| Can we get Phoenix's own liquidation price? | **Yes.** Hawkeye simulation through `@ellipsis-labs/rise` 0.12.1 (built on Kit 8) took 259 ms and 45.6k CU, status `found`. USD = ticks × tickSize × 10^(baseLotsDecimals − 6) |
| Does Pyth's Rust SDK fit Anchor 1.2.1? | **Not cleanly.** It resolves, but pulls `solana-program` 6.0 through `pythnet-sdk` and duplicates ten `solana-*` crates across major versions. We parse the 134-byte account ourselves |
| Does LiteSVM run what we deploy? | **Not 0.10.** Anchor 1.2.2 builds SBPF v3 by default, which LiteSVM 0.10 (agave 3.1) refuses to load. LiteSVM 0.18.3 (agave 4.3) runs the exact binary we deploy |
| Toolchain on the build machine | Rust 1.100.1, Solana CLI 4.1.2, Anchor 1.2.2 (CLI and crate must match), Surfpool 1.9.0 |
| Devnet SOL by airdrop | Rate-limited from the build server. faucet.solana.com instead |

**What the spikes changed.** Settlement accepts any verified Pyth price account instead
of one source. Pyth's own devnet account makes the whole product work without a key, with
touches resolved at its roughly 30 s refresh. A keeper with a Hermes key could post the
exact sub-second update that touched the level, and it would pass the same check; that
path is designed for but not built (cut list, item 4).

## Demo path

| # | User action | UI shows | Program or keeper does | Persists |
|---|---|---|---|---|
| 1 | Opens Markets | SOL ladder: Yes and No prices for levels around spot, six deadlines from 15 minutes to 7 days | Quotes computed in the browser with the program's formula, bit for bit | nothing |
| 2 | Types any price, buys Yes or No | Quote, max cost, wallet prompt, tx hash, filled | `user_create_market` (first buyer only), then `user_buy`: fresh Pyth price, on-chain quote, backing check | Market, Position, Pool totals |
| 3 | Connects a wallet, opens Protect | Phoenix positions with liquidation prices | `/api/protect/[wallet]`: positions over REST, liquidation prices from Hawkeye | nothing |
| 4 | Clicks Protect | "Pays $X if SOL touches $L by tomorrow" | Same as row 2: Yes at the liquidation price, 1, 3 or 7 day cover | same as row 2 |
| 5 | **Watches a live touch** | The market flips to YES, a 30 s challenge countdown, the payout lands, the receipt shows the proof | Keeper sees a price at or past the level and sends `public_settle_touch`, which verifies the Pyth account. After the challenge window it pushes every payout with `public_claim` | Resolved market with its proof, USDC to holders |
| 6 | Opens Pool | Backing, money locked per level, crash test | Reads Pool and Markets | nothing |
| 7 | Opens a receipt | Feed, price, confidence, publish time, verification level, tx | Program events | nothing |

**Aha step: 5.** It gets three safety nets. A "Prove the touch now" button lets anyone
prove the touch from the browser if the keeper is down. A market 0.1% from spot with a 10-minute
deadline makes a touch on camera very likely. And a real settlement from earlier, with its
explorer link, is ready to cut to.

## Diagram

```text
                 Trader / LP wallet (Solflare, Phantom)
                               │ signs tx v1
               ┌───────────────▼───────────────┐  /api/protect  ┌─────────────────────────┐
               │ app/   Next.js on Vercel      ├───────────────►│ Phoenix API + Hawkeye   │
               └───────────────┬───────────────┘                │ (mainnet, read-only)    │
                               │ create, buy, claim, settle now └─────────────────────────┘
               ┌───────────────▼───────────────┐  uses  ┌──────────────────────┐
               │ programs/airbag   (devnet)    │◄───────┤ crates/airbag-math   │
               └───────────────▲───────────────┘        └──────────────────────┘
                               │ settle touch, settle no, payouts, volatility
               ┌───────────────┴───────────────┐  reads ┌──────────────────────────────┐
               │ keeper/   Node                │◄───────┤ Pyth SOL/USD price account   │
               └───────────────────────────────┘        │ on devnet (Wormhole-verified)│
                                                        └──────────────────────────────┘
```

Every box is a folder in this repo or a service you can open.

## Program

State, with PDA seeds in brackets:

```text
Pool      [pool, usdc_mint]             authority, risk_authority, vault, share_mint,
                                        operating_state (Active | BuysPaused), params,
                                        reserved, marked_liabilities, open_markets, event_seq
Asset     [asset, pool, feed_id]        feed_id, exponent, level_tick, sigma_bps inside admin bounds
Market    [market, asset, level,        direction, opened_at, Yes and No shares and premiums,
           deadline, direction]         reserved, marked, positions, status:
                                        Open | ResolvedYes { touch_time, price, conf, prover,
                                        resolved_at } | ResolvedNo { resolved_at }
Position  [position, market, holder]    up to 16 Yes lots { shares, cost, bought_at },
                                        No shares and cost
```

The pool keeps two liability totals, because it answers two different questions.
**Reserved** answers "can every outcome be paid?": each open market's worse outcome,
max(Yes shares, No shares), plus winnings owed on resolved markets. **Marked** answers
"what is an LP share worth?": open positions valued at the model's probability, re-marked
on every trade, so a premium is not booked as profit before its risk has passed. Free
capital is vault minus reserved; net asset value is vault minus marked.

Instructions, named for who may call them:

```text
admin_init_pool, admin_add_asset        pool, vault, LP share mint; the SOL/USD feed
admin_set_params, admin_set_asset       risk settings, each inside a validated range
admin_set_operating_state               pause new buys; settlement and claims cannot be paused
risk_set_volatility                     the keeper's one privilege, inside the admin's bounds
lp_deposit, lp_withdraw                 shares at NAV with an ERC-4626 offset; withdraw only free capital
user_create_market                      any level on the $0.01 grid, deadline on the 5-minute grid, 5 min to 7 days
user_open_position                      sent with the first buy; its rent comes back at the claim
user_buy (side, shares, max_cost)       verified price at most 60 s old and untouched; quote computed on chain
public_settle_touch                     verified touch inside [opened_at, deadline]; tip capped by the market's premiums
public_settle_no                        after deadline + 120 s grace, when no touch was proven
public_claim                            anyone may push a payout; money and rent only go to the holder
devnet_init_test_usdc                   test USDC from a PDA mint that is its own authority
devnet_claim_test_usdc                  up to $10,000 per call, so judges can try it
```

Every Pyth price account the program reads must pass all of these: owned by Pyth's
receiver program, the `PriceUpdateV2` discriminator, `Full` verification (every guardian
signature checked), the market's feed id and exponent, a positive price, confidence within
1% of the price, and a publish time inside [opened_at, deadline] for a touch or within 60 s
of now for a buy.

**The earliest proven touch wins.** A proof sets the touch time to its price's publish
time, and a Yes lot pays only if it was bought more than 5 s before that; later lots are
refunded at cost. Because any verified touch counts, a prover could present a *later*
touch so that Yes bought after seeing the first one still pays. So claims wait out a 30 s
challenge window in which anyone can replace the proof with an earlier verified touch. The
window does not restart, so a challenge cannot delay claims.

Invariants, enforced by the program and checked by the tests:

1. **Fully backed.** After every instruction that moves money, vault >= reserved. Every
   outcome of every market is payable in full, even a crash through every level.
2. **Resolves once.** Open becomes ResolvedYes or ResolvedNo through checked transitions
   and never reopens. Inside the challenge window only the touch time can move, and only
   earlier.
3. **No buying after the fact.** A Yes lot bought after the earliest proven touch, or
   within 5 s before it, is refunded at cost.
4. **Paid once.** A claim closes the position. Each winning share pays 1 USDC one time,
   and the claim releases exactly that position's part of the reserve.
5. **Bookkeeping.** The pool's reserved and marked totals equal the sums over its markets,
   and a market's reserve reaches zero exactly when its last position is claimed.

Measured on the SBPF v3 binary in LiteSVM: opening a position and buying, including the
full on-chain quote, 69,557 CU; settling a touch 16,938 CU; a claim 17,595 CU. 29 program
tests cover the demo path, every way a price account can lie, and the rules above. A
randomized run over 4 seeds (183 markets, 360 buys, 53 touches, 130 expiries, 249 claims)
checks the invariants after every step, prices every buy bit-identically to airbag-math,
and matches every payout to a shadow model.

Pricing lives in `crates/airbag-math`: no_std, fixed point, shared by the program and
the test vectors that keep the browser's quotes identical.

```text
P(touch) for level H, spot S, volatility σ, time T (GBM, zero drift, reflection principle):
  up   (H > S):  b = ln(H/S)   P = N((−b − σ²T/2)/(σ√T)) + (S/H)·N((−b + σ²T/2)/(σ√T))
  down (H < S):  b = ln(S/H)   P = N((−b + σ²T/2)/(σ√T)) + (S/H)·N((−b − σ²T/2)/(σ√T))
Yes = max(1.10·P, or 1.25·P at busy levels; 0.05% of the payout per day)    No = 1 − 0.90·P
```

Yes is not sold when 1.10·P reaches 99¢; No never costs less than 1¢. Yes + No >= 1
always, so no pair of trades beats the pool.

Check against the spec: SOL at $150, a 10x long liquidated at $135.75, σ = 75%, one day
gives P = 1.156% and a Yes price of 1.27¢, which is $12.72 per $1,000 of cover. Tests
compare the fixed-point code with f64 over random inputs (touch probability within 1.4e-9)
and check the properties: P stays in [0, 1], an up-touch never exceeds S/H, and P rises
with σ, T and nearness to spot.

**Measured on real prices.** [keeper/scripts/backtest.ts](../keeper/scripts/backtest.ts)
replays October 2025, the month of Oct 10, minute by minute: the keeper's estimator and
update policy set σ, the pool quotes a 1-hour ladder every hour and a 1-day ladder every
midnight with this formula, and minute highs and lows decide touches (Coinbase's public
candles stand in for Pyth's history, which needs a key). Over 7,812 markets, 1-day markets
expected 54.5 touches and saw 57, and their prices tracked the touch frequency at every
distance; 1-hour markets expected 1,458 and saw 1,192. Two errors remain. The timing of σ:
realized volatility read 54% at midnight before Oct 10's crash, and the keeper now takes the
larger of a three-hour and a thirty-minute estimate so σ rises within the hour a move starts
([keeper/scripts/pricing-study.ts](../keeper/scripts/pricing-study.ts) scores that choice
against the alternatives). And the tail: 1-hour markets priced under 2% touched about four
times as often as priced, the fat tail a lognormal formula leaves out.

## Keeper

Watches the devnet Pyth account through a subscription, with a polling backup when the
subscription goes quiet. It keeps open markets in memory from `getProgramAccounts`. On a
touch it sends `public_settle_touch`, and if someone else proved a later touch than the
first one it saw, it replaces that proof inside the challenge window. It resolves expired markets as No, pushes payouts
and sets volatility from five-minute returns of the prices it watches
([keeper/src/volatility.ts](../keeper/src/volatility.ts)). Its devnet key can do nothing
a stranger could not, except set volatility inside the admin's bounds.

## Web app

Next.js App Router with a Kit 8 plugin client, `walletSigner` and `@solana/react`.
Transactions are v1, with a v0 fallback for wallets that cannot sign v1. Codama generates
the program client from the Anchor IDL into `clients/airbag`. Pages: Markets (home),
market detail, Protect, Pool, Activity and a receipt for any transaction. The only route handler, `/api/protect/[wallet]`,
keeps the Phoenix and mainnet RPC calls behind one seam.

## Seams and fixtures

| Dependency | Used for | Fixture | If it dies |
|---|---|---|---|
| Pyth devnet price account | quotes, touches | a recorded account for the parser tests | buys refuse a price over 60 s old; nothing settles until it refreshes |
| Phoenix REST + Hawkeye | Protect | recorded responses for two public wallets | the recorded view, labelled as recorded |
| Devnet RPC | everything on-chain | none | a second RPC provider |

The on-chain step of the demo runs live on purpose, because the claim is that settlement
is real. Its fallback is an earlier real settlement, never a fixture.

## Security boundaries

```text
User funds:   only the program moves them. Users sign with their own wallets
Keeper key:   devnet, outside the repo. Permissionless calls plus volatility within bounds
Admin key:    devnet, outside the repo. Pause and params within hard limits. Holds upgrade authority
Secrets:      none in the app or the keeper; keypairs live outside the repo. Nothing secret is NEXT_PUBLIC_*
Network:      devnet with test USDC. Phoenix is read on mainnet, read-only
```

## Risks

| Risk | Detected by | Fallback |
|---|---|---|
| Pyth stops refreshing the devnet account | price age shown in the UI | buys pause on staleness; a keyed Hermes path (not built) would post updates itself |
| No devnet SOL | airdrops already fail from the build server | faucet.solana.com, early, for both keys |
| A wallet cannot sign v1 | `supportedTransactionVersions` | v0 client, exercised by `npm run e2e:browser` |
| Phoenix API or Hawkeye down, or rate-limited | seam timeout or 429 | recorded fixture |
| No touch while recording | the clock | near-spot 10-minute market; an earlier settlement |
| The keeper's server is down during judging | markets past deadline stay open | "Prove the touch now" and "Resolve as No" in the app; anyone can settle |
| Pricing exceeds the compute budget | CU measured in tests: open + buy is 69,557 | a cheaper CDF approximation |
| Volatility lags a crash (54% the midnight before Oct 10) | the October 2025 backtest | the fast-up estimate rises within the hour; every payout is reserved before the sale; a jump term is next |

## Cut list

Decided on day one, in this order, so it was not argued later. Where each item stands:

```text
1. Mainnet deployment                          cut: devnet only
2. One-transaction Phoenix trade + cover       not built
3. On-chain volatility                         cut: the keeper sets it, inside the admin's bounds
4. Hermes sub-second touches                   not built: touches use the devnet account
5. Busy-level pricing                          built
6. Keeper payout pushes                        built
```

Never cut: Yes/No markets, verified Pyth settlement, Protect from real Phoenix positions,
the backing invariant, and a live payout in the demo.
