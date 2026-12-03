# Airbag

Prediction markets on price levels, settled in seconds, with one-click liquidation
protection for perp traders. Built on Solana.

- **Touch markets:** "Will SOL touch $135 before Friday 14:00 UTC?" Any price, any
  deadline, Yes or No. One shared USDC pool makes every market.
- **Settlement nobody can dispute:** a signed Pyth price inside the window proves the
  touch, and the program pays out on the spot.
- **Airbag Protect:** reads your Phoenix perp position and buys Yes at its liquidation
  price in one click, so a wick that liquidates you pays your margin back.

Entry for the Solana Foundation's Perps and Prediction Markets hackathon (Dec 2026).

## How it works

[Architecture](docs/architecture.md): the program, the keeper and the web app, how a touch
is proven from a signed Pyth price, the pool's backing rule, and what the day-one spikes
found.

## Status

In development. `design/` holds the product explainer and interface mockups made at the
start of the event.
