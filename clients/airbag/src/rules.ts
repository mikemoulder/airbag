/**
 * The program's resolution rules, mirrored for callers off chain. The keeper uses them to
 * send only transactions the program will accept, and the app uses them to show what can
 * happen next (a "Settle now" button, a claim countdown). The program stays the authority:
 * these checks only save wasted transactions, and each one names the check it mirrors.
 */

import { type PythPrice, bytesToHex } from './airbag';
import { Direction, type Market, type MarketStatus } from './generated';

/** Whether `price` is at or past `level` in `direction` (Direction::is_touched). */
export function isTouched(direction: Direction, price: bigint, level: bigint): boolean {
  return direction === Direction.Up ? price >= level : price <= level;
}

export type TouchRejection =
  | 'not-open'
  | 'not-fully-verified'
  | 'wrong-feed'
  | 'wrong-exponent'
  | 'not-positive'
  | 'confidence-too-wide'
  | 'outside-window'
  | 'not-touched';

/**
 * Why `price` cannot prove a touch on an open market, or null when
 * public_settle_touch would accept it (pyth.rs check_for_asset, then settle.rs).
 */
export function touchRejection(
  market: Market,
  price: PythPrice,
  assetExponent: number,
  maxConfBps: number,
): TouchRejection | null {
  if (market.status.__kind !== 'Open') return 'not-open';
  if (!price.fullyVerified) return 'not-fully-verified';
  if (price.feedId !== bytesToHex(market.feedId)) return 'wrong-feed';
  if (price.exponent !== assetExponent) return 'wrong-exponent';
  if (price.price <= 0n) return 'not-positive';
  if (price.conf * 10_000n > price.price * BigInt(maxConfBps)) return 'confidence-too-wide';
  if (price.publishTime < market.openedAt || price.publishTime > market.deadline) return 'outside-window';
  if (!isTouched(market.direction, price.price, market.level)) return 'not-touched';
  return null;
}

/** When claims open (MarketStatus::claims_open_at): after the challenge window for Yes. */
export function claimsOpenAt(status: MarketStatus, challengeSecs: number): bigint | null {
  switch (status.__kind) {
    case 'Open':
      return null;
    case 'ResolvedYes':
      return status.resolvedAt + BigInt(challengeSecs);
    case 'ResolvedNo':
      return status.resolvedAt;
  }
}

/** Whether public_settle_no would resolve the market at chain time `now` (MarketStatus::expire). */
export function canResolveNo(market: Market, now: bigint, graceSecs: number): boolean {
  return market.status.__kind === 'Open' && now > market.deadline + BigInt(graceSecs);
}

/**
 * Whether `price` would replace the proven touch on a Yes market: an earlier verified
 * touch inside the window, while the challenge is open (MarketStatus::correct_touch).
 */
export function canCorrectTouch(
  market: Market,
  price: PythPrice,
  assetExponent: number,
  maxConfBps: number,
  now: bigint,
  challengeSecs: number,
): boolean {
  if (market.status.__kind !== 'ResolvedYes') return false;
  if (now >= market.status.resolvedAt + BigInt(challengeSecs)) return false;
  if (price.publishTime >= market.status.touchTime) return false;
  const asOpen: Market = { ...market, status: { __kind: 'Open' } };
  return touchRejection(asOpen, price, assetExponent, maxConfBps) === null;
}
