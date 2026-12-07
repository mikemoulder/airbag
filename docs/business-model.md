# Business model

Airbag sells one thing in two forms: a payout if SOL touches a price before a deadline. Traders
buy it as a Yes or No on any level. Perp traders buy it as cover at their own liquidation price.
One USDC pool takes the other side of every trade, and Airbag earns a fee on each one.

## Who pays, and for what

| Customer | Buys | Why they pay |
|---|---|---|
| Leveraged perp traders | Protect: a Yes at their position's liquidation price | Liquidation takes the whole margin. Cover far from spot costs cents per dollar of payout |
| Price traders | Yes or No at any level, 15 minutes to 7 days | A quote at the exact price and time they care about, not the nearest listed strike |
| Liquidity providers | Pool shares | The pool earns the spread on every trade it takes |
| Perp venues and wallets (next) | An embedded cover button | A new product for their users, and a share of the fee |

## How the money flows

```text
trader pays premium + fee ──► pool vault (premium)  ──► LPs earn the spread as risk passes
                          └─► Airbag treasury (fee)  ──► the business
venue that embeds Airbag  ──► sets its own fee on the same buy, paid to its account
```

Three revenue lines, in the order they exist:

1. **Distribution fee, built and live on devnet.** 1% of the premium, paid in the same transaction
   as the buy and after it, so a failed buy takes nothing. Every ticket shows it before you sign,
   and every receipt shows what the treasury received, read from the transaction's own token
   balances. First devnet fee: a $25.00 order paid $24.75 to the pool and $0.2475 to the treasury
   in one transaction. The cap is 500 bps, enforced by the client. Code:
   [`distributionFee`](../clients/airbag/src/trade.ts), [`app/src/lib/fee.ts`](../app/src/lib/fee.ts).
2. **The pool's spread, built, goes to LPs.** The program prices Yes at 1.10x the model's touch
   probability and No at 1 minus 0.9x, so the pool earns on both sides. Every payout is reserved
   before a sale, and one market may never risk more than 10% of the pool. Airbag earns this line
   too by holding pool shares from its treasury (protocol-owned liquidity); that is a deposit, not
   new code.
3. **Venue revenue share, built in the client, first integration next.** The same fee parameter
   takes any recipient account, so a venue that embeds cover beside its positions sets its own
   fee. Once integrations bypass the Airbag app, the protocol's fee moves into the program (one
   parameter and one transfer in `user_buy`), so it holds whoever builds the front end.

Later: the touch probabilities the pool already computes for every level, sold as a
liquidation-risk feed to venues and risk desks.

## Unit economics, measured

From the October 2025 replay ([`backtest.ts`](../keeper/scripts/backtest.ts),
[`pricing-study.ts`](../keeper/scripts/pricing-study.ts)), selling $1 of Yes on every one of
7,812 markets at the live keeper's quotes:

| | 1-hour markets | 1-day markets |
|---|---|---|
| Pool net, as a share of premiums | 26% | 5% |
| Losing days in the month | 3 of 31, worst Oct 10 at -$3.01 | |

A pool that sells both sides never had a losing day in any configuration tested. Protect makes
the book lean Yes, so the one-sided numbers above are the ones to plan on.

An illustration, not a forecast: at $1M of premium a month, the 1% fee is $10,000 to Airbag;
the pool keeps 5% to 26% of premiums depending on the mix of deadlines ($50,000 to $260,000 to
LPs), and a treasury holding a fifth of the pool earns a fifth of that.

## What traders pay, against the alternatives

| | Trader's cost | What it buys |
|---|---|---|
| Kalshi | Taker fee 0.07 x contracts x P x (1 - P): 3.5% of cost at 50 cents, 6.65% at 5 cents, plus the book's spread | Listed strikes, a regulated US exchange |
| Polymarket crypto | Taker fee coefficient 0.05 on BTC 5 and 15 minute up/down, 0.01 on other crypto (from Nov 20, 2026), plus the book's spread | Listed ladders, deep books on the popular ones |
| Airbag | 10% over the model's fair Yes price, plus 1% | A firm quote at any level and deadline, with no order book to fill |

Airbag is not the cheapest place to trade a popular strike. It is the only place that quotes the
strike you need: your liquidation price, to the cent, until the time you choose.

## Competitors

| | Product | Levels and deadlines | Settles on | Liquidity | Cover for a perp |
|---|---|---|---|---|---|
| Polymarket | "What price will SOL hit" ladders; 5 and 15 minute up/down | Fixed thresholds per week, month or year | Binance one-minute candles | Order book | No |
| Kalshi, tokenized on Solana via DFlow and Jupiter | Crypto price markets | Listed strikes | Kalshi's rules | Order book | No |
| Hyperliquid HIP-4 Outcomes | Fully collateralized binaries beside its perps | Recurring dailies from templates | Hyperliquid validators | Order book | No |
| Limitless (Base) | Hourly and daily price markets | Listed | Its oracle setup | Order book and AMM | No |
| Bybit Perp Protect | Buys an option against your Bybit perp | Strikes the system picks | Settlement price at expiry | Bybit's options book | Yes, Bybit only, centralized |
| **Airbag** | Touch markets and Protect | **Any level, 15 minutes to 7 days** | **Pyth price verified by the program** | **One pool quotes everything** | **Yes, from on-chain Phoenix positions** |

## Why Airbag wins where it competes

- **It pays on the path, the way liquidation works.** A perp is liquidated the moment price
  touches its level. Bybit's cover pays on the settlement price at expiry, and a price hedge
  that settles on the close misses the wick: on Oct 10, 2025 a level 15% below the open was
  touched at 21:13 UTC and SOL closed above it.
- **No cold start.** Order books need a market maker at every strike. The pool prices any level
  from one volatility, so the thousandth odd strike costs nothing to list.
- **Settlement anyone can check.** The program verifies the Pyth price (owner, discriminator,
  full verification, feed, time window, confidence) before paying, and anyone can submit the proof.
- **Distribution where the risk is.** Protect reads positions and liquidation prices straight
  from Phoenix's own risk engine, so it can sit beside the position as a button.
- **New assets are configuration.** `admin_add_asset` lists any asset with a Pyth feed; no
  program change.

## Go to market

1. Phoenix: a cover button beside each position, the venue earning its share of the fee.
2. Wallets that already route prediction markets on Solana: Airbag as the price-market and
   cover backend.
3. BTC and ETH through `admin_add_asset`, then the assets Phoenix lists.
4. Liquidity: a treasury deposit first, then LPs on the measured returns.

## Risks, and what answers them

| Risk | Answer |
|---|---|
| Tails priced low: 1-hour markets priced under 2% touched about four times as often | A jump term in the touch probability (needs a program upgrade); until then, per-market loss caps |
| Volatility lags a crash | The keeper's fast-up estimate rises within the hour (202% vs 130% at 21:00 on Oct 10) |
| A one-sided Yes book from Protect | Every payout reserved before sale; at most 10% of the pool on one market |
| Regulation of event contracts and insurance-like products | Devnet today. Mainnet needs a legal structure by region, as Kalshi and Polymarket each had to build |
| Oracle failure | A touch is proven only with a fresh, fully verified, confident Pyth price; without one the market cannot pay Yes and resolves No after its deadline and grace |

## Built and planned

| | Status |
|---|---|
| Touch markets, pool, verified Pyth settlement, Protect from Phoenix | Built, devnet |
| 1% distribution fee to a treasury, shown on tickets and receipts | Built, devnet |
| Fee parameter for venues (any recipient, capped) | Built in the client |
| Protocol fee inside the program | Planned |
| Treasury as LP | Planned (a deposit) |
| Phoenix integration, more assets, risk feed | Planned |

## Sources

- Kalshi fee formula: [Kalshi fee schedule](https://kalshi.com/docs/kalshi-fee-schedule.pdf),
  [Allium on why the fee peaks at 50 cents](https://allium.so/blog/kalshi-fees-why-the-cost-peaks-near-50-cents/)
- Polymarket fees: [Polymarket fee documentation](https://docs.polymarket.com/trading/fees),
  [November 2026 changes](https://docs.polymarket.com/programs/fee-and-rebate-changes-november-2026)
- Polymarket SOL ladders: [What price will Solana hit before 2027](https://polymarket.com/event/what-price-will-solana-hit-before-2027)
- Kalshi on Solana: [Kalshi's announcement](https://news.kalshi.com/p/kalshi-solana-tokenized-predictions)
- Hyperliquid HIP-4: [HIP-4 documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets),
  [The Block](https://www.theblock.co/news/ecosystems/2026-02-02-hyperliquid-outcome-prediction-markets-limited-risk-options-trading-388023)
- Limitless: [DefiLlama](https://defillama.com/protocol/limitless-exchange)
- Bybit Perp Protect: [Bybit help center](https://www.bybit.com/en/help-center/article/Introduction-to-Perpetual-Protect),
  [Bybit guide](https://www.bybit.com/en/learn/bybit-guide/contract-insurance)

Competitor facts were checked on Dec 7, 2026 and change often.
