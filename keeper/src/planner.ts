// What the keeper should do now, as a pure function of chain state, the latest verified
// price and chain time. Nothing here remembers anything: a restarted keeper plans the
// same duties from the same chain, so a crash can delay a settlement but never lose one.

import type { Address } from '@solana/kit';

import {
  type Market,
  type Position,
  type PythPrice,
  canResolveNo,
  claimsOpenAt,
  touchRejection,
} from '@airbag/client';

/** A verified price as the keeper saw it: which account holds it, and when it arrived. */
export type ObservedPrice = PythPrice & { account: Address; seenAtMs: number };

export type BookMarket = { address: Address; data: Market };
export type BookPosition = { address: Address; data: Position };

export type Book = {
  markets: readonly BookMarket[];
  /** Open positions by market address. A claimed position is closed, so it drops out. */
  positions: ReadonlyMap<Address, readonly BookPosition[]>;
};

/** The pool and asset parameters the rules depend on, read from chain. */
export type Rules = {
  assetExponent: number;
  maxConfBps: number;
  settleGraceSecs: number;
  challengeSecs: number;
};

export type Duty =
  | { kind: 'settle-touch'; key: string; market: Address; price: ObservedPrice }
  | { kind: 'settle-no'; key: string; market: Address }
  | { kind: 'claim'; key: string; market: Address; position: Address; holder: Address };

/**
 * Touches come first: they are the only duty whose evidence can vanish, because the price
 * account they cite is overwritten by the next update. Expiries and payouts wait safely.
 *
 * `marginSecs` absorbs drift between this machine's estimate of chain time and the
 * validator's clock, so time-gated duties are sent only once the program will accept them.
 */
export function planDuties(
  book: Book,
  price: ObservedPrice | null,
  now: bigint,
  rules: Rules,
  marginSecs = 2n,
): Duty[] {
  const touches: Duty[] = [];
  const expiries: Duty[] = [];
  const claims: Duty[] = [];
  const safeNow = now - marginSecs;

  for (const { address, data } of book.markets) {
    if (data.status.__kind === 'Open') {
      if (price && touchRejection(data, price, rules.assetExponent, rules.maxConfBps) === null) {
        touches.push({ kind: 'settle-touch', key: `touch:${address}:${price.publishTime}`, market: address, price });
      } else if (canResolveNo(data, safeNow, rules.settleGraceSecs)) {
        expiries.push({ kind: 'settle-no', key: `no:${address}`, market: address });
      }
      continue;
    }
    const opensAt = claimsOpenAt(data.status, rules.challengeSecs);
    if (opensAt === null || safeNow < opensAt) continue;
    for (const position of book.positions.get(address) ?? []) {
      claims.push({
        kind: 'claim',
        key: `claim:${position.address}`,
        market: address,
        position: position.address,
        holder: position.data.holder,
      });
    }
  }
  return [...touches, ...expiries, ...claims];
}
