# Airbag

**Markets on whether SOL touches a price before a deadline, settled on Solana by a
verified Pyth price seconds after the touch, and one-click cover that pays a Phoenix
perp trader when SOL reaches their liquidation price.**

**[Open the app](https://airbag-one.vercel.app)** (no wallet needed: choose "Use a demo wallet") ·
[Program on devnet](https://explorer.solana.com/address/6yupBUCD1Qx1R6gvJaRYsiobvtQbNYNL9FquMSqhXmtT?cluster=devnet) ·
[A touch proven on chain](https://explorer.solana.com/tx/53iVS3jyoKKDAikiF6jqXyZHUELer4X7B5xLGanaZ4zsemATt2yc9r4EYz66tUo99CcGQUd5jYXRUePNcEtgV4n2?cluster=devnet) ·
[Its payout, 36 s later](https://explorer.solana.com/tx/25XfT4B23btHqMdkKM4vUhaDoCtCvaYgfiaP5ST2vQFwqtC693C7jhtCRdXrryfEUSQxe2HwG77AyF2RCdpqioZ1?cluster=devnet) ·
[Architecture](docs/architecture.md)

![The Markets board: SOL touch levels priced live from Pyth, from 15 minutes to 7 days](assets/screenshots/markets.jpg)

Built for the Solana Foundation's
[Perps and Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets)
hackathon (December 2026), on Pyth price feeds and Phoenix perpetuals. The first commit
is from Dec 3, 2026.

---

## The problem

A trader holds a 10x SOL long on Phoenix. SOL dips through their liquidation price for a
few minutes, then recovers. The position is gone, and the recovery does not bring it
back.

Liquidation depends on the path the price takes, not on where it ends: one print through
the level closes the position. A hedge that settles on the price at expiry misses exactly
the case that hurts. In October 2025, by Coinbase's minute prices, SOL touched 57 levels
set 2.5% to 20% from its midnight price within the day, and 28 of them were back across
by the close. On Oct 10 it
fell from $221.03 to $176.85 at 21:25 UTC and closed at $188.82: a level 15% down was
touched at 21:13, and a hedge settled on the close paid nothing for it. Prediction markets that ask about prices list a few fixed levels,
each its own thin market, so the level a trader needs is rarely on offer, and they
resolve hours or days later.

## What we built

A **touch market** asks "Will SOL touch $X before T?" for any level on the $0.01 grid and
any deadline from 5 minutes to 7 days. Each Yes share pays $1 if a verified Pyth price at
or past the level is published before the deadline; otherwise each No share pays $1. One
USDC pool sells both sides of every market, and the first buyer creates the market in the
same transaction as their buy.

- **Markets** (the home page): a SOL ladder priced live from Pyth, with six deadlines from
  15 minutes to 7 days. Every quote is the program's own math, bit for bit, so the number
  on screen is what the buy costs.
- **Protect**: enter any Phoenix wallet or connect yours. Airbag reads its open SOL perp
  positions, asks Phoenix's own risk engine for each position's liquidation price, and
  offers Yes at that level for 1, 3 or 7 days. The payout starts at what the position
  would lose on the way to liquidation, up to what the pool takes on one market, and the
  trader can change it.
- **A page for every market**, from open to paid: the live price against the level, the
  proof when it lands, the 30 s challenge window, the payout. Anyone can prove a touch or
  resolve a market as No from the browser if the keeper is down.
- **Pool**: deposit test USDC for LP shares at net asset value, and a crash test of what
  the pool would pay if SOL moved anywhere from -50% to +50% and stayed.
- **Activity and receipts**: every Airbag transaction decoded from the program's own
  events, with the measured time from Pyth's publish time to each proof landing, and usage
  since launch (wallets, buys, premiums, touches, USDC paid to winners). That count is shown
  as complete only when its events run from #1 to the pool's on-chain event counter with
  none missing; a cold server reads the history in pages of 100 transactions.

![Protect: a public Phoenix trader's SOL position, its Hawkeye liquidation price and the cover for it](assets/screenshots/protect.jpg)

## Integrations

| Technology | Role in the system | Where |
|---|---|---|
| Pyth price feeds (`PriceUpdateV2` on Solana) | The settlement oracle. Every buy and every touch proof reads a Wormhole-verified price account that the program parses and checks itself | [`programs/airbag/src/pyth.rs`](programs/airbag/src/pyth.rs) |
| Phoenix perps: public REST API and Hawkeye through [`@ellipsis-labs/rise`](https://www.npmjs.com/package/@ellipsis-labs/rise) | Protect's input: a wallet's real positions and Phoenix's own liquidation price for each | [`app/src/lib/phoenix.ts`](app/src/lib/phoenix.ts) |
| Helius RPC | The devnet node behind the keeper, the app's server and the scripts. `getTransactionsForAddress` reads the program's history 100 full transactions a request, so a cold server counts usage since launch in one request per hundred transactions (0.72 s for the whole history) instead of one request per transaction | [`app/src/lib/activity-server.ts`](app/src/lib/activity-server.ts) |
| Solana transaction v1 (SIMD-0385) with `@solana/kit` 8 | Every transaction the app, the keeper and the scripts send. Wallets that cannot sign v1 get a v0 transaction | [`app/src/hooks/use-send.ts`](app/src/hooks/use-send.ts) |
| Anchor 1.2.2 and Codama | The program, and the TypeScript client generated from its IDL | [`programs/airbag`](programs/airbag), [`clients/airbag`](clients/airbag) |
| LiteSVM 0.18.3 | Runs the exact SBPF v3 binary we deploy, in 29 program tests | [`programs/airbag/tests/program`](programs/airbag/tests/program) |
| Surfpool 1.9.0 | Forks devnet with the deployed program, the pool and Pyth's account, rewrites the price, moves the clock, and runs the real keeper through a market's whole life | [`scripts/surfpool-e2e.ts`](scripts/surfpool-e2e.ts) |

### Pyth

Pyth's receiver program posts price updates on Solana as `PriceUpdateV2` accounts, each
carrying its Wormhole verification level, feed id, price, confidence and publish time.
The Airbag program reads that account itself and accepts a price only when every check
passes: owned by Pyth's receiver program, the `PriceUpdateV2` discriminator, `Full`
verification (a partially verified update is refused), the market's feed id and exponent, a
positive price, a confidence within 1% of the price, and a publish time inside
`[opened_at, deadline]` for a touch, or within 60 s of now for a buy. Without that, a touch
market needs a trusted resolver or a dispute period measured in hours. With it, anyone,
including a stranger's bot, can prove a touch with an account the program verifies, and
the market resolves in the same transaction.

**A note on the Rust SDK.** `pyth-solana-receiver-sdk` 2.0.0 pulls `solana-program` 6.0
through `pythnet-sdk` 3.0, while Anchor 1.2 builds on the 3.x line, so adding it duplicates
ten `solana-*` crates. We parse the 134-byte account by hand instead, with the layout pinned
by a recorded devnet account in the tests
([`tests/fixtures/pyth-sol-usd-devnet.bin`](programs/airbag/tests/fixtures/pyth-sol-usd-devnet.bin)).
Hermes has required an API key since Pyth's Aug 26, 2026 upgrade, so the keyless source is
Pyth's own SOL/USD account on devnet, refreshed about every 32 s. The program accepts any
verified account, so an update posted from Hermes would pass the same checks.

**The earliest touch wins.** Any verified price inside the window proves a touch, so a
prover could present a *later* touch to let Yes bought after the first one pay. The proof's
publish time therefore becomes the touch time, Yes bought less than 5 s before it (or
after) is refunded at cost, and payouts wait out a 30 s challenge window in which anyone
can replace the proof with an earlier verified touch ([`settle.rs`](programs/airbag/src/instructions/settle.rs)).

### Phoenix

Phoenix publishes open positions through a public REST API and exposes Hawkeye, the margin
simulation behind its own liquidations, through the Rise SDK. Protect reads a wallet's open
SOL positions over REST, then asks Hawkeye, simulated against mainnet, for each position's
liquidation price, cross-margin included (120 to 490 ms and 45,600 to 56,800 CU per
position, measured Dec 3). The level therefore comes from Phoenix's own margin math rather
than an estimate of ours, and the cover pays at or before the price at which Phoenix would
liquidate. Everything Phoenix returns is parsed field by field as untrusted input. Hawkeye
answers in ticks; Airbag converts them to Pyth units exactly, in integers, and rounds the
level toward the current price so the touch never comes later than the liquidation
([`app/src/lib/cover.ts`](app/src/lib/cover.ts)).

**A note on the Rise SDK.** `createPhoenixClient` falls back to `SOLANA_RPC_URL` when it is
given no RPC URL. In a project whose `SOLANA_RPC_URL` is devnet, Hawkeye then simulates
against devnet, where Phoenix's accounts do not exist. `phoenix.ts` always passes
`PHOENIX_RPC_URL`, or public mainnet.

## Business model

Traders pay a premium and a 1% fee in one transaction. The premium goes to the pool, whose
liquidity providers earn the spread (Yes at 1.10x the model probability, No at 1 minus 0.9x);
the fee goes to Airbag's treasury, and the receipt shows what it received, read from the
transaction's token balances. A venue that embeds cover beside its perps sets its own fee on the
same buy, which is how Protect reaches perp traders where their positions are. Competitors,
unit economics from the October 2025 replay, pricing against Kalshi and Polymarket, and the
risks: [docs/business-model.md](docs/business-model.md).

## How it works

```text
                 Trader or LP wallet (any Wallet Standard wallet)
                               │ signs transaction v1 (v0 if the wallet has no v1)
               ┌───────────────▼───────────────┐  /api/protect  ┌─────────────────────────┐
               │ app/   Next.js                ├───────────────►│ Phoenix REST + Hawkeye  │
               └───────────────┬───────────────┘                │ (mainnet, read-only)    │
                               │ create, buy, claim, prove now  └─────────────────────────┘
               ┌───────────────▼───────────────┐  uses  ┌──────────────────────┐
               │ programs/airbag   (devnet)    │◄───────┤ crates/airbag-math   │
               └───────────────▲───────────────┘        └──────────────────────┘
                               │ prove touch, resolve No, push payouts, volatility
               ┌───────────────┴───────────────┐  reads ┌──────────────────────────────┐
               │ keeper/   Node                │◄───────┤ Pyth SOL/USD price account   │
               └───────────────────────────────┘        │ on devnet (Wormhole-verified)│
                                                        └──────────────────────────────┘
```

From a buy to a payout, with times measured on devnet on Dec 3:

1. **Buy.** The buyer signs `user_buy`, preceded by `user_create_market` when the market
   is new and by `user_open_position` on their first buy in it. The program reads a Pyth price no older than
   60 s, refuses the buy if the level is already touched, prices it on chain with
   `airbag-math`, and refuses it if the pool could no longer pay every outcome.
2. **Touch.** The keeper watches the Pyth account. When a verified price at or past an open
   market's level is published, it sends `public_settle_touch`. Both proofs landed 3 to 4 s
   after Pyth's publish time, by the chain's block times, at 16,937 CU. About a second of
   that is the keeper's own transaction; the rest is the update reaching devnet and the
   keeper.
3. **Challenge.** The market is now resolved Yes at that price's publish time. For 30 s,
   anyone may replace the proof with an earlier verified touch.
4. **Payout.** Once the window closes, the keeper pushes `public_claim` for every position:
   $1 per winning Yes share, straight to the holder's wallet, 34 to 36 s after the proof.
   The prover earns a $0.10 tip out of the market's premiums.
5. **No touch.** After the deadline and 120 s of grace, anyone may call `public_settle_no`,
   and No holders are paid the same way.

![Market 7VSg's page: SOL's path through the level, the Pyth price the program verified drawn into it, the proof 3 s after it was published, and every event from open to paid](assets/screenshots/market-proof.jpg)

## Technical highlights

- **Touch probability, in fixed point, on chain.** [`crates/airbag-math`](crates/airbag-math)
  is `no_std` fixed point: ln, exp, sqrt, the normal CDF, and the probability of touching a
  level under geometric Brownian motion (the reflection principle). Against `f64` over
  100,000 random cases its worst error is 1.42e-9 of a dollar per share. The TypeScript port
  in `clients/airbag` matches 500 golden vectors from the crate bit for bit, so the browser
  quotes exactly what the chain charges.
- **Fully backed, enforced.** For each open market the pool reserves the larger of its Yes
  and No shares, plus winnings owed on resolved markets. After every instruction that moves
  money, the vault must hold at least that much, so every outcome of every market stays
  payable, even a crash through every level. A randomized run over 4 seeds (183 markets,
  360 buys, 53 touches, 130 expiries, 249 claims) checks this after every step, prices
  every buy bit-identically to `airbag-math`, matches every payout to a shadow model, and
  requires each of its 61 refused buys to fail for an expected reason: a cap, a full
  position, or Yes above 99 cents
  ([`invariants.rs`](programs/airbag/tests/program/invariants.rs)).
- **LP shares that do not book premiums as profit.** Net asset value counts each market's
  open shares at the model's probability, re-marked whenever the market trades, so a
  premium becomes profit only as its risk passes. Shares are minted at that value with an ERC-4626 style offset against the
  first-depositor donation attack.
- **Volatility the keeper measures.** The keeper sets the pool's one volatility per asset
  from five-minute log returns: the larger of a three-hour and a thirty-minute half-life
  estimate, so it rises within the hour a crash starts and decays at the slow pace. On six hours of SOL it logged
  from Pyth, returns between consecutive updates read 91.2% annualized and 17-minute
  returns 82.3%: a fit of price noise against return length puts the noise at 0.027% per
  price, worth 8 points at 32 s and under 1 at five minutes. The starting value counts as
  half an hour of returns rather than a whole window, and prices the program would refuse
  for settlement are skipped. `npm run measure:vol -w @airbag/keeper` reproduces every
  number from the [recorded prices](keeper/fixtures/sol-usd-devnet-2026-12-04.csv)
  ([`volatility.ts`](keeper/src/volatility.ts)). Live, from Dec 4 to 5, SOL fell from
  $67 to $56 with 5-minute candles of -8% and -6%. The keeper, reading only Pyth, moved
  the on-chain volatility from 82.5% to 277% and back down in 18 updates; at 11:46 UTC on
  Dec 5 its estimate read 246%, against 266% realized in Coinbase's 5-minute candles over
  the same 25 hours.
- **Backtested through October 2025, the month of Oct 10.** The pool's pricing and the
  keeper's estimator and update policy, replayed minute by minute over 7,812 markets
  (a 1-hour ladder every hour, a 1-day ladder every midnight), with minute highs and lows
  deciding touches. 1-day markets expected 54.5 touches and saw 57; by distance, their
  prices tracked the month's frequency (10% away: 4.4% priced, 3.2% touched; 15% away:
  1.4% and 1.6%). Two things fail. Timing: realized volatility lags, and with one
  three-hour estimate it still read 130% at 21:00 UTC on Oct 10, an hour before the low.
  Tails: short, far moves come more often than a lognormal model says (1-hour markets
  priced under 2% touched 1.9% of the time against 0.4% priced).
- **The estimator was chosen by measurement.** [`pricing-study.ts`](keeper/scripts/pricing-study.ts)
  (`npm run study:pricing -w @airbag/keeper`) replays the month once per configuration on
  the same 7,812 markets. Against the three-hour estimate with its Yes margin raised until it
  collects the same premiums ($1,664 on $1 per market), the fast-up estimate earns about the
  same ($415 against $434) with a smaller worst day (-$3.01 against -$5.43) and smaller daily
  swings ($10.31 against $11.70): it charges more while a move is under way, not all the
  time. On Oct 10 it read 202% at 21:00. Rejected: a higher `min_yes_bps_per_day` floor
  (100 bps a day moved the tail by $1.79, since the tail is mostly 1-hour markets) and the
  flat margin raise. The costs, kept: No gets cheaper when volatility jumps (selling $1 of No
  on every market nets -$113 instead of +$23; a book holding both sides never had a losing
  day in any configuration), and the keeper sends about 33 updates a day instead of 11.
  Selling Yes on every market at the live keeper's quotes earned 26% of premiums on 1-hour
  markets and 5% on 1-day ones, with 3 losing days, the worst Oct 10 at -$3.01. Prices are
  Coinbase's public minute candles, standing in for Pyth, whose history now needs a key
  ([`backtest.ts`](keeper/scripts/backtest.ts), `npm run backtest -w @airbag/keeper`).

## Evidence

Real transactions on devnet, Dec 3 to 5, 2026 (explorer links):

| What | Transaction | Measured |
|---|---|---|
| Touch proven, market Bb84 (Yes if SOL rises to $68.77) | [rUvjDzmD…](https://explorer.solana.com/tx/rUvjDzmDYpxYZAorFMteSoTmpG7kGBkNkq9KnHz7UbQ8CM5ARoWZrQmoTYbPWTZJCREQazkdhhwAX3B365pqdWw?cluster=devnet) | landed 4 s after Pyth published the price, 16,937 CU |
| $50 paid to its Yes holder | [3WpBdS8d…](https://explorer.solana.com/tx/3WpBdS8dRBQ3UZdjfgRSiSQ5x9Yiq6AzkeKnTUcmcZz9AMWBGcKACqu2XzNtFJXuZNZWb57NtteBXYeqmrymvWy3?cluster=devnet) | 34 s after the proof |
| Touch proven, market 7VSg (Yes if SOL falls to $68.53) | [53iVS3jy…](https://explorer.solana.com/tx/53iVS3jyoKKDAikiF6jqXyZHUELer4X7B5xLGanaZ4zsemATt2yc9r4EYz66tUo99CcGQUd5jYXRUePNcEtgV4n2?cluster=devnet) | landed 3 s after Pyth published the price, 16,938 CU |
| $30 paid to its Yes holder | [25XfT4B2…](https://explorer.solana.com/tx/25XfT4B23btHqMdkKM4vUhaDoCtCvaYgfiaP5ST2vQFwqtC693C7jhtCRdXrryfEUSQxe2HwG77AyF2RCdpqioZ1?cluster=devnet) | 36 s after the proof |
| Market FBJ3 resolved No (SOL never fell to $66.54) | [5nFFPrPT…](https://explorer.solana.com/tx/5nFFPrPTYa8bTYsFnnQxNwYenhtppGoM5jbuJzVsUvqgPFavaTgUMu1i3Z1DpovcDhu2HJi6WfrKCjYoK98Sm6iv?cluster=devnet) | 12 s after deadline plus grace, 15,133 CU |
| $40 paid to its No holder | [4UZ5kuJN…](https://explorer.solana.com/tx/4UZ5kuJNjyX4fi4msUsLGcfJswCeDNDvsBCFbCtHBn7VduRwERoJMEMsd99ApgwmsxUYDxhH8HxUPWHGonBchZom?cluster=devnet) | 3 s later |
| Touch proven by the running keeper overnight, market 7Hqi (Yes if SOL falls to $60.33) | [2pkN7A7L…](https://explorer.solana.com/tx/2pkN7A7LtxPzjeGz794K7WJWWJjwmahebFEx8Y3sboMj9PzfA8aHyheyZgctibZZyiwE2Gpt5gUkEX7BVkVBHySR?cluster=devnet) | Dec 4, 22:25:25, 5 s after Pyth published the price |
| $100 paid to its Yes holder | [3wry65qj…](https://explorer.solana.com/tx/3wry65qjc3mzb3xmC8BLkNqoJaFmUFanh4KhU5Lqwkfj2vZ7QHXNDHUQf7FRMT9h7xJGiKWGWsVUCVGVGnT8RH7w?cluster=devnet) | 33 s after the proof |
| Volatility raised during the drop: the keeper sets SOL's to 277% | [4fZYS88n…](https://explorer.solana.com/tx/4fZYS88nwfkDyqtbZeXCz19NFp7XNURu2QiCZpcvv8vuv5LS9zz91G1mgc47RcuaDLtZ6bZjcTZTPCPifdjHjxE?cluster=devnet) | Dec 4, 22:58:10, 8,271 CU |
| Bought from the browser: the app's buy flow, signed as v0 by a Wallet Standard wallet, opening market 7EGN in the same transaction | [yY3iJ4uy…](https://explorer.solana.com/tx/yY3iJ4uyuyatz9UVbq6M6nMu3yncF1PnWgKy1QxT4w6oDSvN1nrNMqBFWczivq2s67m53GHDKaHnCNKkjrffnfa?cluster=devnet) | Dec 4, confirmed 0.8 s after the click, 92,449 CU |
| Protect from the browser: cover for public Phoenix trader ExBB…'s short at its Hawkeye liquidation price, $154.97 | [3QbCyAu2…](https://explorer.solana.com/tx/3QbCyAu21AkWrwzpj8MRpG9EFUQgXuyCn17J8EGUan7Vr65wXrpgGdxvLQk43MgTEvZvmVFQfuDWy1V3gG5V82QH?cluster=devnet) | Dec 4, $830 of cover for $0.42, confirmed 2.3 s after the click |

Times are block times, to the second, as the explorer shows them. Each proof carries the
Pyth publish time it used in its event, and `npm run receipt -- <signature>` prints both.

Tests, all passing on Dec 8:

| Suite | Tests | Run |
|---|---|---|
| Pricing math, against `f64` and its properties | 13 | `cargo test -p airbag-math` |
| Program: Pyth parser, then LiteSVM on the deployable binary | 5 + 29 | `NO_DNA=1 anchor build --ignore-keys && cargo test -p airbag` |
| TypeScript client: math vectors, the Pyth reader, rules, quotes, LP, risk, the distribution fee | 30 | `npm test -w @airbag/client` |
| Keeper: duty planning, volatility (the fast-up estimator in a burst, in calm, across a restart), a replay of real prices | 16 | `npm test -w @airbag/keeper` |
| App: Protect's cover rules, the server's retries on a rate-limited node, the demo wallet's funding limits and its Ed25519 signer, the usage count and its gap check, a finished market's chart window | 21 | `npm test -w @airbag/app` |
| A devnet fork in Surfpool: two buys, the real keeper with a key made on the spot, a rewritten Pyth price proven as a touch, a clock jump, the Yes payout, the No resolution and its payout, the backing invariant after every step | end to end, about 18 s | `npm run e2e:surfpool` |
| Browser on devnet: connect a wallet, take test USDC, buy from the board or Protect, open the receipt, or decline in the wallet; or start with no wallet at all | end to end | `npm run e2e:browser [-- --page protect \| --reject \| --demo]` |

## Quick start

The program is already deployed on devnet, so the app runs against it with no keys.

```bash
git clone <this repo> airbag && cd airbag
npm install                  # Node 22 or later
npm run app                  # http://localhost:3000
```

You should see the Markets board with SOL's live Pyth price. To trade with no wallet
installed, open the wallet panel and choose **Use a demo wallet**: a key kept in your
browser, sent 0.05 devnet SOL by a sponsor key and $1,000 of test USDC by the program's
faucet, with no further clicks (a fresh browser to a confirmed buy took 11.2 s). Or connect
your own devnet wallet holding a little SOL ([faucet.solana.com](https://faucet.solana.com))
and use "Get $1,000 test USDC" in the wallet panel. Protect works for any Phoenix wallet
with no connection at all.

To build and test the program (Rust 1.100.1, Solana CLI 4.1.2, Anchor 1.2.2):

```bash
NO_DNA=1 anchor build --ignore-keys   # a clone has no program keypair; keep the devnet ID
cargo test -p airbag-math -p airbag
npm test --workspaces
```

With the app running, `npm run e2e:browser` makes a trader's first buy in headless Chrome:
it registers a Wallet Standard test wallet in the page (a devnet key it creates outside
the repo, which needs 0.1 SOL) and clicks through connect, faucet, buy and receipt. With
`-- --demo` it starts from nothing instead: one click on the demo wallet, then the buy.

To run a keeper of your own, copy `.env.example` to `.env`, point `KEEPER_KEYPAIR_PATH` at
a devnet keypair holding some SOL, and run `npm run keeper`. Proving touches, resolving
expiries and pushing payouts are open to anyone; only the pool's risk authority can set
volatility.

| Variable | What it is | Default |
|---|---|---|
| `SOLANA_RPC_URL` | Devnet RPC for the keeper, the scripts and the app's server | public devnet |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | Devnet RPC for the browser | public devnet |
| `PHOENIX_RPC_URL` | Mainnet RPC for Hawkeye's simulations, read-only | public mainnet |
| `KEEPER_KEYPAIR_PATH` | The keeper's devnet keypair, outside the repo | `~/.config/solana/airbag-keeper.json` |
| `DEMO_SPONSOR_SECRET` | The devnet key that funds demo wallets (keypair JSON array), server only; empty turns demo wallets off | reads `~/.config/solana/airbag-demo-sponsor.json` |

## What is real, what is not

**Real, on devnet:** the program and every market, buy, proof and payout in it; the
prices, which are Pyth's own Wormhole-verified SOL/USD account; the keeper, running on our
server; test USDC from a faucet in the program, whose mint only the program can sign for.
The demo wallet is a real key that signs real devnet transactions; it lives in your
browser's storage and signs without asking, so it is for test money only. Its funding
limits are kept in the server's memory, so a restart or a second serverless instance
starts them again; the chain check (no grant to a wallet that already has SOL) and the
sponsor's reserve still hold.

**Real, read-only on mainnet:** Phoenix positions and Hawkeye liquidation prices for any
wallet you enter in Protect.

**Recorded:** when Phoenix cannot be reached, Protect shows a recorded response for its
sample wallets, labelled as recorded.

**Not built:** sub-second touches from Hermes (touches resolve at the devnet account's
refresh, about every 32 s), buying a Phoenix perp and its cover in one transaction, assets
other than SOL, and mainnet.

## Limitations

- A wick shorter than the devnet account's refresh can be missed: the program sees only the
  prices Pyth posts, and a keyed Hermes path would post the exact touching update.
- One volatility per asset, set by the keeper as the pool's risk authority inside the
  admin's bounds. There is no term structure, so a 15-minute and a 7-day market share it;
  the backtest shows the cost: 1-hour markets priced 22% more touches than happened.
- Realized volatility looks backward. The fast estimate shortens the lag to under an hour,
  but on a calm morning the far cover is still cheapest just when a crash is about to make it
  pay, as on Oct 10 (54% at midnight). The backing rule keeps every payout funded.
- The touch formula is lognormal, so it underprices short, far moves about fourfold (part of
  that is one venue's minute wicks reaching further than Pyth's aggregate). Far cover is what
  Protect sells, so this is the next pricing change, and it needs a program upgrade.
- The admin key holds the program's upgrade authority and can pause new buys. It cannot
  pause settlement or payouts.
- Devnet and test USDC only.
- LPs carry the market risk. The backing rule keeps every outcome payable; it does not stop
  realized moves from outrunning the premiums.

## Roadmap

**Built:** touch markets at any level and deadline from one pool; settlement by a verified
Pyth price with an earliest-proof challenge; Protect from live Phoenix positions; LP
deposits and withdrawals at net asset value; a keeper that proves, resolves, pays and sets
volatility; the web app with receipts for every transaction; a browser test of the buy and
Protect paths; a Surfpool run of a market's whole life against a cloned Pyth account; a
backtest of October 2025.

**Next:** Hermes updates posted by the keeper for sub-second touches; a
jump term in the touch probability for short, far moves and a volatility term structure,
fitted on data outside October and scored by the same study.

**Vision, not built:** cover for any venue's liquidation prices, more assets, a Phoenix trade
and its cover in one transaction, and a volatility surface per deadline.

## Repository

```text
programs/airbag/      the Anchor program: pool, markets, positions, Pyth checks, settlement
crates/airbag-math/   fixed-point pricing, shared by the program and the test vectors
clients/airbag/       the Codama client, the math port, the Pyth reader, events, rules
keeper/               proves touches, resolves expiries, pushes payouts, sets volatility;
                      the volatility measurements and the October 2025 backtest
app/                  Next.js: Markets, market pages, Protect, Pool, Activity, receipts
scripts/              devnet setup, a command-line trade, a receipt printer, codegen,
                      the browser test and the Surfpool run
docs/                 the architecture: design, invariants and measurements
design/               the day-one product explainer and interface mockups
assets/screenshots/   the images in this README
```

Open-source components: the app's base styles and motion in `app/public/assets` come from the
MIT-licensed tasteskill kit (its licence is kept beside it), the charts are TradingView's
Lightweight Charts (Apache 2.0), the interface icons are Lucide (ISC), the Solana and Rust marks come
from Simple Icons and SVG Logos (both CC0; the marks stay their owners' trademarks, credits in
`app/public/assets/icons/icons-credits.json`), and the rest are the packages in each `package.json`.
Everything else in the repository was written during the hackathon.

## Why Solana

- **The oracle is an account the program can read.** Pyth posts each price on Solana as a
  Wormhole-verified `PriceUpdateV2` account, so the program checks the proof itself in the
  same transaction that settles the market: 16,937 CU, landing 3 to 5 s after Pyth published.
- **The perp positions are public state.** Phoenix's positions and its Hawkeye margin
  simulation run on Solana, so Protect reads any trader's liquidation price from the venue's
  own math with no API key and no permission from the trader.
- **Small trades stay worth making.** A transaction fee is a fraction of a cent and a buy
  confirms 0.8 to 1.9 s after the click (measured from the browser), so $0.04 of cover for a
  $79 payout is a sensible trade, and the keeper can push every payout to every holder
  instead of waiting for them to claim.

## Why it matters

A liquidation is a touch, so cover against it should be one too. A verified price that
anyone can present, checked by a program anyone can read, turns "did the price get there?"
into a question with an answer in seconds, and lets one pool quote any level a trader
needs instead of a few that a venue chose to list.
