// Plain-language lines for the program's events.

import { type DecodedEvent, Direction, Side, math, priceToNumber } from '@airbag/client';

import { price, short, usd, when } from '@/lib/format';

export type MarketInfo = { level: bigint; direction: Direction; deadline: bigint };

export function marketLine(m: MarketInfo | undefined, address: string): string {
  if (!m) return `market ${short(address)}`;
  return `SOL ${m.direction === Direction.Up ? 'rises to' : 'falls to'} ${price(m.level)} by ${when(m.deadline)}`;
}

export function who(address: string, keeper: string | undefined): string {
  return keeper && address === keeper ? 'the keeper' : short(address);
}

export type Described = { kind: string; title: string; detail: string; market?: string };

const clock = (unix: bigint | number) => new Date(Number(unix) * 1000).toLocaleTimeString('en-GB');

export function describe(
  e: DecodedEvent,
  markets: Map<string, MarketInfo>,
  keeper: string | undefined,
  blockTime: number | null,
): Described {
  switch (e.name) {
    case 'Bought': {
      const d = e.data;
      const side = d.side === Side.Yes ? 'Yes' : 'No';
      const chance = (math.toNumber(d.probability) * 100).toFixed(1);
      return {
        kind: 'buy',
        title: `${who(d.holder, keeper)} bought ${side}: ${marketLine(markets.get(d.market), d.market)}`,
        detail: `${usd(d.shares)} payout for ${usd(d.cost)} · ${chance}% chance at SOL ${price(d.spot, -8, 4)}${d.busy ? ' · busy level' : ''}`,
        market: d.market,
      };
    }
    case 'MarketCreated': {
      const d = e.data;
      return {
        kind: 'open',
        title: `Market opened: ${marketLine({ level: d.level, direction: d.direction, deadline: d.deadline }, d.market)}`,
        detail: `SOL was ${price(d.priceAtOpen, -8, 4)} · opened by ${short(d.creator)}`,
        market: d.market,
      };
    }
    case 'TouchProven': {
      const d = e.data;
      const lag = blockTime === null ? '' : ` · landed ${Math.max(0, blockTime - Number(d.publishTime))} s after Pyth published`;
      return {
        kind: 'touch',
        title: `Touch proven: ${marketLine(markets.get(d.market), d.market)}`,
        detail: `Pyth showed SOL at $${priceToNumber(d.price, d.exponent).toFixed(4)} at ${clock(d.publishTime)}${lag} · proven by ${who(d.prover, keeper)}, tip ${usd(d.tip)}`,
        market: d.market,
      };
    }
    case 'TouchCorrected': {
      const d = e.data;
      return {
        kind: 'touch',
        title: `Earlier touch proven: ${marketLine(markets.get(d.market), d.market)}`,
        detail: `Pyth at ${clock(d.publishTime)} replaces the proof from ${clock(d.replacedTouchTime)}`,
        market: d.market,
      };
    }
    case 'ResolvedNo': {
      const d = e.data;
      return {
        kind: 'expire',
        title: `Ended untouched, No wins: ${marketLine(markets.get(d.market), d.market)}`,
        detail: `Settled by ${who(d.settler, keeper)}, tip ${usd(d.tip)}`,
        market: d.market,
      };
    }
    case 'Claimed': {
      const d = e.data;
      const paid = d.paid > 0n ? `Paid ${usd(d.paid)}` : 'Closed a position';
      const refund = d.refunded > 0n ? ` and refunded ${usd(d.refunded)}` : '';
      return {
        kind: d.paid > 0n ? 'paid' : 'closed',
        title: `${paid}${refund} to ${short(d.holder)}`,
        detail: `${marketLine(markets.get(d.market), d.market)} · sent by ${who(d.claimedBy, keeper)}`,
        market: d.market,
      };
    }
    case 'LiquidityAdded':
      return {
        kind: 'pool',
        title: `${short(e.data.provider)} added ${usd(e.data.amount)} to the pool`,
        detail: `Pool value before: ${usd(e.data.navBefore)}`,
      };
    case 'LiquidityRemoved':
      return {
        kind: 'pool',
        title: `${short(e.data.provider)} took ${usd(e.data.amount)} out of the pool`,
        detail: `Pool value before: ${usd(e.data.navBefore)}`,
      };
    case 'VolatilitySet':
      return {
        kind: 'risk',
        title: `Volatility set to ${(e.data.sigmaBps / 100).toFixed(1)}%`,
        detail: `From SOL's realized moves, by ${who(e.data.setBy, keeper)}`,
      };
    case 'PoolStateChanged':
      return { kind: 'risk', title: 'Pool state changed', detail: '' };
    case 'PoolInitialized':
      return { kind: 'pool', title: 'Pool created', detail: '' };
  }
}
