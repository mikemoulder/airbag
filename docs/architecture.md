# Airbag architecture

One Anchor program holds every rule that money depends on. A keeper process and a
Next.js app sit around it, and neither can move funds the program would not move for
anyone else.

## Summary

```text
Style:        one on-chain program, one keeper process, one web app. No database: state is on-chain
Stack:        Anchor 1.2.1 (Rust), @solana/kit 8 with transaction v1, Next.js, Node 22
Deploys:      3. Program on devnet, app on Vercel, keeper on an always-on server
Deployed at:  not yet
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
| Toolchain on the build machine | Rust 1.100.1, Solana CLI 4.1.2, Anchor 1.2.1, Surfpool 1.9.0 |
| Devnet SOL by airdrop | Rate-limited from the build server. faucet.solana.com instead |

**What the spikes changed.** Settlement accepts any verified Pyth price account instead
of one source. Pyth's own devnet account makes the whole product work without a key, with
touches resolved at its roughly 30 s refresh. With a Hermes key, the keeper posts the
exact sub-second update that touched the level, and it passes the same check. One
verifier, two sources, and the keyless one is the fallback.

## Demo path

| # | User action | UI shows | Program or keeper does | Persists |
|---|---|---|---|---|
| 1 | Opens Markets | SOL ladder: Yes and No prices for levels around spot, three deadlines | Quotes computed in the browser with the program's formula | nothing |
| 2 | Types any price, buys Yes or No | Quote, max cost, wallet prompt, tx hash, filled | `user_create_market` (first buyer only), then `user_buy`: fresh Pyth price, on-chain quote, backing check | Market, Position, Pool totals |
| 3 | Connects a wallet, opens Protect | Phoenix positions with liquidation prices | `/api/protect/[wallet]`: positions over REST, liquidation prices from Hawkeye | nothing |
| 4 | Clicks Protect | "Pays $X if SOL touches $L by tomorrow" | Same as row 2: Yes at the liquidation price, 1-day cover | same as row 2 |
| 5 | **Watches a live touch** | The market flips to YES, the payout lands, the receipt shows the proof | Keeper sees a price at or past the level and sends `public_settle_touch`, which verifies the Pyth account. Winners are paid | Resolved market with its proof, USDC to holders |
| 6 | Opens Pool | Backing, money locked per level, crash test | Reads Pool and Markets | nothing |
| 7 | Opens a receipt | Feed, price, confidence, publish time, verification level, tx | Program events | nothing |

**Aha step: 5.** It gets three safety nets. A "Settle now" button lets anyone prove the
touch from the browser if the keeper is down. A market 0.1% from spot with a 10-minute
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
               │ programs/airbag   (devnet)    │◄───────┤ crates/airbag-math   │◄── scripts/backtest
               └───────────────▲───────────────┘        └──────────────────────┘
                               │ settle touch, settle no, payouts
               ┌───────────────┴───────────────┐  reads ┌──────────────────────────────┐
               │ keeper/   Node                │◄───────┤ Pyth: devnet price account,  │
               └───────────────────────────────┘        │ Hermes stream (with a key)   │
                                                        └──────────────────────────────┘
```

Every box is a folder in this repo or a service you can open.

## Program

State, with PDA seeds in brackets:

```text
Pool      [pool, usdc_mint]           authority, risk_authority, vault, share_mint, operating_state
                                      (Normal | BuysPaused | WithdrawOnly), liabilities, params, event_seq
Asset     [asset, feed_id]            feed_id, level_tick, sigma_bps (set by the keeper within admin bounds)
Market    [market, feed_id, level,    direction, opened_at, yes_shares, no_shares, premiums,
           direction, deadline]       status: Open | Yes { touch_time, price, conf } | No
Position  [position, market, user]    up to 8 lots { side, shares, cost, bought_at }, claimed
```

Instructions, named for who calls them:

```text
admin_init_pool, admin_set_params, admin_set_operating_state, risk_set_volatility
lp_deposit, lp_withdraw                 shares priced at vault minus unclaimed winnings;
                                        withdraw only from unlocked money
user_create_market                      any level on the tick grid, deadline on a 5-minute grid, up to 7 days
user_buy (side, shares, max_cost)       price at most 60 s old and not already touched; quote computed on-chain
public_settle_touch                     verified Pyth price inside the window, at or past the level
public_settle_no                        after deadline + grace, when no touch was proven
user_claim                              pays winners; refunds lots bought at or after the touch time
devnet_claim_test_usdc                  test-USDC faucet so judges can try it
```

Every Pyth price account the program reads must pass all of these: owned by Pyth's
receiver program, `PriceUpdateV2` discriminator, `Full` verification (every guardian
signature checked), the market's feed id, publish time inside [opened_at, deadline] for a
touch or within 60 s of now for a buy, and confidence within `max_conf_bps` of the price.

Invariants, asserted at the end of every instruction and covered by tests:

1. **Fully backed.** Vault ≥ Σ over open markets of max(Yes shares, No shares), plus
   unclaimed winnings. Every outcome is payable in full, even a crash through every level.
2. **Resolves once.** Open becomes Yes or No and never changes again. Yes needs a verified
   touch; No needs the deadline plus grace to have passed.
3. **No buying after the fact.** A lot pays only if it was bought before the touch's
   publish time. Later lots are refunded at cost, so the only window left is the chain
   clock's skew, a few seconds.
4. **Paid once.** Each winning share pays exactly 1 USDC, one time.

Pricing lives in `crates/airbag-math`: no_std, fixed point, shared by the program, the
backtest and the test vectors that keep the browser's quotes identical.

```text
P(touch) for level H, spot S, volatility σ, time T (GBM, zero drift, reflection principle):
  up   (H > S):  b = ln(H/S)   P = N((−b − σ²T/2)/(σ√T)) + (S/H)·N((−b + σ²T/2)/(σ√T))
  down (H < S):  b = ln(S/H)   P = N((−b + σ²T/2)/(σ√T)) + (S/H)·N((−b − σ²T/2)/(σ√T))
Yes = max(1.10·P, or 1.25·P at busy levels; 0.05% of the payout per day)    No = 1 − 0.90·P
```

Check against the spec: SOL at $150, a 10x long liquidated at $135.75, σ = 75%, one day
gives P ≈ 1.16% and a Yes price of 1.28¢, which is $12.80 per $1,000 of cover. Tests
compare the fixed-point code with f64 over random inputs and check the properties: P stays
in [0, 1], an up-touch never exceeds S/H, and P rises with σ, T and nearness to spot.
Compute units are measured per instruction.

## Keeper

Watches the devnet Pyth account through a subscription, and the Hermes stream when
`PYTH_API_KEY` is set. It keeps open markets in memory from `getProgramAccounts`. On a
touch it sends `public_settle_touch`, posting the Hermes update first when that was the
source. It resolves expired markets as No, pushes payouts and sets volatility from recent
prices. Its devnet key can do nothing a stranger could not, except set volatility inside
the admin's bounds.

## Web app

Next.js App Router with a Kit 8 plugin client, `walletSigner` and `@solana/react`.
Transactions are v1, with a v0 fallback for wallets that cannot sign v1. Codama generates
the program client from the Anchor IDL into `clients/airbag`. Pages: Markets (home),
market detail, Protect, Pool, Activity. The only route handler, `/api/protect/[wallet]`,
keeps the Phoenix and mainnet RPC calls behind one seam.

## Seams and fixtures

| Dependency | Used for | Fixture | If it dies |
|---|---|---|---|
| Pyth devnet price account | quotes, keyless touches | recorded account snapshots | buys pause on staleness; keeper uses Hermes |
| Hermes (with a key) | sub-second touches | recorded stream for keeper tests | keeper falls back to the devnet account |
| Phoenix REST + Hawkeye | Protect | recorded responses for two public wallets | fixture, with a "demo data" badge |
| Devnet RPC | everything on-chain | seed data for the UI before deploy | a second RPC provider |

The on-chain step of the demo runs live on purpose, because the claim is that settlement
is real. Its fallback is an earlier real settlement, never a fixture.

## Security boundaries

```text
User funds:   only the program moves them. Users sign with their own wallets
Keeper key:   devnet, outside the repo. Permissionless calls plus volatility within bounds
Admin key:    devnet, outside the repo. Pause and params within hard limits. Holds upgrade authority
Secrets:      PYTH_API_KEY lives in the keeper's environment only. Nothing secret is NEXT_PUBLIC_*
Network:      devnet with test USDC. Phoenix is read on mainnet, read-only
```

## Build order

```text
Thu Dec 3   spikes, toolchain, this brief                                          done
            Anchor workspace builds; math crate with its tests; pool, market, buy on Surfpool
Fri Dec 4   the aha path on Surfpool: buy, settle_touch with a real cloned Pyth account, claim
            then real pricing, settle_no, the invariants and their tests
Sat Dec 5   program on devnet, keeper running, app shell deployed and reading the chain
Sun Dec 6   Protect, Pool, Activity, receipts; the full demo path on the deployed URL
Mon Dec 7   Oct 10 2025 backtest, states and errors, fixtures, rehearsal; one-tx Phoenix test (stretch)
Tue Dec 8   feature freeze 19:00 UTC, record, submit before 21:00 UTC (22:00 in Nigeria)
```

## Risks

| Risk | Detected by | Fallback |
|---|---|---|
| The Hermes trial ends during judging (until Dec 15) | keeper logs a 401 | the keyless devnet account, already the baseline |
| Pyth stops refreshing the devnet account | price age shown in the UI | buys pause on staleness; the keeper posts updates with a key |
| No devnet SOL | airdrops already fail from the build server | faucet.solana.com, early, for both keys |
| A wallet cannot sign v1 | `supportedTransactionVersions` | v0 client |
| Phoenix API or Hawkeye down, or rate-limited | seam timeout or 429 | recorded fixture |
| No touch while recording | the clock | near-spot 10-minute market; an earlier settlement |
| The keeper's server is down during judging | markets past deadline stay open | "Settle now" in the app; anyone can settle |
| Pricing exceeds the compute budget | CU measured in tests | a cheaper CDF approximation |

## Cut list

In this order, decided now so it is not argued later:

```text
1. Mainnet deployment
2. One-transaction Phoenix trade + cover (keep the Surfpool test for the video)
3. On-chain volatility (keep the keeper-set value)
4. Hermes sub-second touches (keep the keyless devnet account)
5. Busy-level pricing (keep the flat margin)
6. Push payouts (keep user claims)
```

Never cut: Yes/No markets, verified Pyth settlement, Protect from real Phoenix positions,
the backing invariant, and a live payout in the demo.
