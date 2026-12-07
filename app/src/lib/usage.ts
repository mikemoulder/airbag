// The program's usage since it went live, counted from its own events: who bought, how much,
// what settled and what was paid. Every event carries the pool's running sequence number, so
// the count can also prove it is complete: no number missing between the first and the last.
// Pure, so it is tested on its own; lib/activity-server.ts reads the events.

import { type DecodedEvent, Side } from '@airbag/client';

export type UsageItem = { signature: string; blockTime: number | null; event: DecodedEvent };

export type Usage = {
  /** Distinct wallets that bought at least once. */
  traders: number;
  buys: number;
  yesBuys: number;
  /** Premiums paid into the pool, USDC base units. */
  traded: bigint;
  marketsOpened: number;
  touchesProven: number;
  resolvedNo: number;
  /** USDC paid to holders, refunds included. */
  paidOut: bigint;
  /** Positions claimed (a losing one closes with nothing paid). */
  claims: number;
  /** Distinct wallets that deposited liquidity. */
  liquidityProviders: number;
  transactions: number;
  firstTime: number | null;
  lastTime: number | null;
  /** Sequence numbers seen, and how many are missing between the lowest and the highest. */
  events: number;
  firstSeq: bigint | null;
  lastSeq: bigint | null;
  missing: number;
};

const seqOf = (e: DecodedEvent): bigint | null => {
  const s = (e.data as { seq?: unknown }).seq;
  return typeof s === 'bigint' ? s : null;
};

export function usageOf(items: UsageItem[]): Usage {
  const traders = new Set<string>();
  const providers = new Set<string>();
  const signatures = new Set<string>();
  const seqs = new Set<bigint>();
  const u: Usage = {
    traders: 0, buys: 0, yesBuys: 0, traded: 0n, marketsOpened: 0, touchesProven: 0, resolvedNo: 0,
    paidOut: 0n, claims: 0, liquidityProviders: 0, transactions: 0, firstTime: null, lastTime: null,
    events: 0, firstSeq: null, lastSeq: null, missing: 0,
  };
  for (const it of items) {
    const e = it.event;
    signatures.add(it.signature);
    if (it.blockTime !== null) {
      u.firstTime = u.firstTime === null ? it.blockTime : Math.min(u.firstTime, it.blockTime);
      u.lastTime = u.lastTime === null ? it.blockTime : Math.max(u.lastTime, it.blockTime);
    }
    const seq = seqOf(e);
    if (seq !== null) seqs.add(seq);
    switch (e.name) {
      case 'Bought':
        u.buys += 1;
        if (e.data.side === Side.Yes) u.yesBuys += 1;
        u.traded += e.data.cost;
        traders.add(e.data.holder);
        break;
      case 'MarketCreated':
        u.marketsOpened += 1;
        break;
      case 'TouchProven':
        u.touchesProven += 1;
        break;
      case 'ResolvedNo':
        u.resolvedNo += 1;
        break;
      case 'Claimed':
        u.claims += 1;
        u.paidOut += e.data.paid;
        break;
      case 'LiquidityAdded':
        providers.add(e.data.provider);
        break;
      default:
        break;
    }
  }
  u.traders = traders.size;
  u.liquidityProviders = providers.size;
  u.transactions = signatures.size;
  u.events = seqs.size;
  if (seqs.size > 0) {
    const sorted = [...seqs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    u.firstSeq = sorted[0];
    u.lastSeq = sorted[sorted.length - 1];
    u.missing = Number(u.lastSeq - u.firstSeq + 1n) - seqs.size;
  }
  return u;
}
