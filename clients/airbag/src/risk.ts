/**
 * The pool's crash test: what it would pay if SOL moved to a price and stayed there.
 * A continuous path from spot to the target crosses every level between them, so each of
 * those markets is touched and its Yes side is paid; every other open market ends
 * untouched and its No side is paid; a settled market owes what it already owes.
 *
 * The program keeps `reserved` = the sum over markets of each one's worst outcome
 * (max(yes, no) while open, the winning side once settled) and refuses any buy that would
 * leave the vault below it (Pool::check_backing). No scenario can pay more than that sum,
 * which is what the crash test shows, price by price.
 */

import { Direction, type Market } from './generated';
import { isTouched } from './rules';

export type Exposure = {
  level: bigint;
  direction: Direction;
  /** Paid if touched. */
  yes: bigint;
  /** Paid if not. */
  no: bigint;
  /** For a settled market, what it still owes whatever SOL does; null while open. */
  owed: bigint | null;
};

/**
 * A market's exposure at `now` (unix seconds), or null when it owes nothing more.
 * Past its deadline an open market can no longer be touched by any future price (a proof
 * must be published no later than the deadline): it settles on what already happened, so
 * until it does, it counts at its worst outcome, as the program holds it back.
 */
export function exposureOf(m: Market, now: bigint): Exposure | null {
  const base = { level: m.level, direction: m.direction, yes: m.yesShares, no: m.noShares };
  if (m.status.__kind !== 'Open') return m.reserved > 0n ? { ...base, yes: 0n, no: 0n, owed: m.reserved } : null;
  if (m.yesShares === 0n && m.noShares === 0n) return null;
  if (now > m.deadline) return { ...base, owed: m.yesShares > m.noShares ? m.yesShares : m.noShares };
  return { ...base, owed: null };
}

/** What the pool pays if SOL goes to `target` and stays there until every deadline. */
export function payoutAt(exposures: Exposure[], target: bigint): bigint {
  let total = 0n;
  for (const e of exposures) {
    if (e.owed !== null) total += e.owed;
    else total += isTouched(e.direction, target, e.level) ? e.yes : e.no;
  }
  return total;
}

/** The sum of every market's worst outcome: what the program holds back (Pool::reserved). */
export function worstCase(exposures: Exposure[]): bigint {
  return exposures.reduce((sum, e) => sum + (e.owed ?? (e.yes > e.no ? e.yes : e.no)), 0n);
}

export type Scenario = { moveBps: number; price: bigint; payout: bigint };

/** Payouts for SOL moving by each of `movesBps` from `spot` (10_000 bps = +100%). */
export function crashTest(exposures: Exposure[], spot: bigint, movesBps: number[]): Scenario[] {
  return movesBps.map((moveBps) => {
    const price = (spot * BigInt(10_000 + moveBps)) / 10_000n;
    return { moveBps, price, payout: payoutAt(exposures, price) };
  });
}
