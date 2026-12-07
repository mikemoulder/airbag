/**
 * Quoting and building a buy, shared by the app and the scripts. The quote is the
 * program's own computation (math.ts is bit-exact) from the same Pyth account the
 * transaction will cite. Only the chain clock and the price can move before it lands,
 * and max_cost bounds what that may cost the buyer.
 *
 * quoteBuy mirrors user_create_market and user_buy check by check, so a form can say why
 * an order would fail before a wallet ever opens.
 */

import {
  type Address,
  type EncodedAccount,
  type GetMultipleAccountsApi,
  type MaybeEncodedAccount,
  type Instruction,
  type Rpc,
  type TransactionSigner,
  fetchEncodedAccounts,
} from '@solana/kit';
import { SYSVAR_CLOCK_ADDRESS, getSysvarClockDecoder } from '@solana/sysvars';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTokenDecoder,
  getTransferCheckedInstruction,
} from '@solana-program/token';

import {
  type AirbagAddresses,
  DEADLINE_GRID_SECS,
  MAX_MARKET_SECS,
  MIN_MARKET_SECS,
  PYTH_SOL_USD_DEVNET,
  type PythPrice,
  bytesToHex,
  findMarketPda,
  readPriceUpdate,
} from './airbag';
import {
  AIRBAG_PROGRAM_ADDRESS,
  type Asset,
  Direction,
  type Market,
  OperatingState,
  type Pool,
  Side,
  findPositionPda,
  getAssetDecoder,
  getMarketDecoder,
  getPoolDecoder,
  getUserBuyInstruction,
  getUserCreateMarketInstruction,
  getUserOpenPositionInstruction,
} from './generated';
import { type PricingParams, SECONDS_PER_YEAR, costOf, fromBps, quote } from './math';
import { isTouched } from './rules';

export type MarketKey = { level: bigint; deadline: bigint; direction: Direction };

/** What a quote needs from chain, read as close together as possible. */
export type TradeState = {
  pool: Pool;
  vaultBalance: bigint;
  asset: Asset;
  /** The Pyth update the transaction will cite. */
  price: PythPrice;
  /** Best estimate of the validator clock. */
  chainTime: bigint;
  /** The market if it exists; null means this buy creates it. */
  market: Market | null;
};

export type BuyProblem =
  | 'buys-paused'
  | 'asset-disabled'
  | 'level-off-grid'
  | 'deadline-off-grid'
  | 'deadline-out-of-range'
  | 'price-rejected'
  | 'price-stale'
  | 'wrong-direction'
  | 'already-touched'
  | 'market-not-open'
  | 'market-expired'
  | 'order-too-small'
  | 'yes-not-offered'
  | 'market-cap';

export type BuyQuote = {
  side: Side;
  shares: bigint;
  /** Model touch probability, 1e12 = 100%. */
  probability: bigint;
  /** Price per share, 1e12 = $1 per share-dollar. */
  unitPrice: bigint;
  cost: bigint;
  /**
   * The most the buy may charge; above it the program rejects the buy instead. The larger
   * of cost plus the slippage percent and the cost at an adverse price move (see
   * adverseUnitPrice), so a buy near the level survives Pyth's next update.
   */
  maxCost: bigint;
  busy: boolean;
  /** Why the program would reject this buy now, or null. */
  problem: BuyProblem | null;
};

function existing(account: MaybeEncodedAccount, name: string): EncodedAccount {
  if (!account.exists) throw new Error(`${name} account ${account.address} not found`);
  return account;
}

/**
 * Reads everything a quote needs in one getMultipleAccounts call, so the pool, the
 * vault, the price and the clock all come from the same slot.
 */
export async function readTradeState(
  rpc: Rpc<GetMultipleAccountsApi>,
  addrs: AirbagAddresses,
  market: Address | null,
  priceAccount: Address = PYTH_SOL_USD_DEVNET,
): Promise<TradeState> {
  const keys = [addrs.pool, addrs.vault, addrs.asset, priceAccount, SYSVAR_CLOCK_ADDRESS, ...(market ? [market] : [])];
  const [poolRaw, vaultRaw, assetRaw, priceRaw, clockRaw, marketRaw] = await fetchEncodedAccounts(rpc, keys, {
    commitment: 'confirmed',
  });
  const priceAccountData = existing(priceRaw, 'price');
  const price = readPriceUpdate(priceAccountData.programAddress, priceAccountData.data);
  if (!price) throw new Error(`${priceAccount} is not a Pyth PriceUpdateV2`);
  return {
    pool: getPoolDecoder().decode(existing(poolRaw, 'pool').data),
    vaultBalance: getTokenDecoder().decode(existing(vaultRaw, 'vault').data).amount,
    asset: getAssetDecoder().decode(existing(assetRaw, 'asset').data),
    price,
    chainTime: BigInt(getSysvarClockDecoder().decode(existing(clockRaw, 'clock').data).unixTimestamp),
    market: marketRaw?.exists ? getMarketDecoder().decode(marketRaw.data) : null,
  };
}

/** Seconds a quote assumes will pass before the buy lands. */
const LANDING_SECS = 2n;

export function netAssetValue(pool: Pool, vaultBalance: bigint): bigint {
  return vaultBalance > pool.markedLiabilities ? vaultBalance - pool.markedLiabilities : 0n;
}

/** The program's direction for a new market at `level`, or null when spot sits on it. */
export function directionFor(spot: bigint, level: bigint): Direction | null {
  if (level > spot) return Direction.Up;
  if (level < spot) return Direction.Down;
  return null;
}

/** The earliest deadline on the grid the program will still accept when the buy lands. */
export function earliestDeadline(chainTime: bigint, minSecs: bigint = MIN_MARKET_SECS): bigint {
  const target = chainTime + minSecs + 60n;
  return ((target + DEADLINE_GRID_SECS - 1n) / DEADLINE_GRID_SECS) * DEADLINE_GRID_SECS;
}

export function quoteBuy(state: TradeState, key: MarketKey, side: Side, shares: bigint, slippageBps = 100): BuyQuote {
  const { pool, asset, price, market } = state;
  const params = pool.params;
  const now = state.chainTime + LANDING_SECS;
  const nav = netAssetValue(pool, state.vaultBalance);
  const yesShares = market?.yesShares ?? 0n;
  const busy = side === Side.Yes && yesShares * 10_000n > BigInt(params.busyThresholdBps) * nav;

  const result = (problem: BuyProblem | null, probability = 0n, unitPrice = 0n, boundPrice = 0n): BuyQuote => {
    const cost = unitPrice > 0n ? costOf(shares, unitPrice) : 0n;
    const byPercent = (cost * BigInt(10_000 + slippageBps) + 9_999n) / 10_000n;
    const byMove = boundPrice > unitPrice ? costOf(shares, boundPrice) : 0n;
    const maxCost = byMove > byPercent ? byMove : byPercent;
    return { side, shares, probability, unitPrice, cost, maxCost, busy, problem };
  };

  if (pool.operatingState !== OperatingState.Active) return result('buys-paused');
  if (!asset.enabled) return result('asset-disabled');

  if (market === null) {
    if (key.level <= 0n || key.level % asset.levelTick !== 0n) return result('level-off-grid');
    if (key.deadline % DEADLINE_GRID_SECS !== 0n) return result('deadline-off-grid');
    const span = key.deadline - now;
    if (span < MIN_MARKET_SECS || span > MAX_MARKET_SECS) return result('deadline-out-of-range');
  } else {
    if (market.status.__kind !== 'Open') return result('market-not-open');
    if (now >= market.deadline) return result('market-expired');
  }

  if (
    !price.fullyVerified ||
    price.feedId !== bytesToHex(asset.feedId) ||
    price.exponent !== asset.exponent ||
    price.price <= 0n ||
    price.conf * 10_000n > price.price * BigInt(params.maxConfBps)
  ) {
    return result('price-rejected');
  }
  if (now - price.publishTime > BigInt(params.maxPriceAgeSecs)) return result('price-stale');

  if (market === null) {
    const direction = directionFor(price.price, key.level);
    if (direction === null) return result('already-touched');
    if (direction !== key.direction) return result('wrong-direction');
  } else if (isTouched(key.direction, price.price, key.level)) {
    return result('already-touched');
  }

  if (shares < params.minOrder) return result('order-too-small');

  const pricing: PricingParams = {
    yesMarginBps: params.yesMarginBps,
    busyMarginBps: params.busyMarginBps,
    noFactorBps: params.noFactorBps,
    minYesBpsPerDay: params.minYesBpsPerDay,
    maxYesPriceBps: params.maxYesPriceBps,
    minNoPriceBps: params.minNoPriceBps,
  };
  const q = quote(price.price, key.level, asset.sigmaBps, key.deadline - now, pricing, busy);
  if (side === Side.Yes && q.yesPrice >= fromBps(params.maxYesPriceBps)) return result('yes-not-offered', q.probability);
  const unitPrice = side === Side.Yes ? q.yesPrice : q.noPrice;

  // The per-market loss cap, on the totals this buy would leave.
  const cost = costOf(shares, unitPrice);
  const yes = yesShares + (side === Side.Yes ? shares : 0n);
  const no = (market?.noShares ?? 0n) + (side === Side.No ? shares : 0n);
  const premiums = (market?.yesPremiums ?? 0n) + (market?.noPremiums ?? 0n) + cost;
  const worst = yes > no ? yes : no;
  const loss = worst > premiums ? worst - premiums : 0n;
  if (loss * 10_000n > BigInt(params.maxMarketLossBps) * nav) return result('market-cap', q.probability, unitPrice);

  const bound = adverseUnitPrice(price.price, key, side, asset.sigmaBps, key.deadline - now, pricing, busy);
  return result(null, q.probability, unitPrice, bound);
}

/**
 * How long a quote must hold: the wallet approval, the landing, and Pyth's next update
 * (about every 30 s on devnet), any of which can hand the program a newer price.
 */
export const PRICE_MOVE_WINDOW_SECS = 60n;
/** How large a move over that window the cost bound absorbs, in standard deviations. */
export const PRICE_MOVE_SIGMAS = 2;

/**
 * The unit price after SOL moves PRICE_MOVE_SIGMAS standard deviations of its volatility
 * over PRICE_MOVE_WINDOW_SECS, in the direction that costs this buyer more: toward the
 * level for Yes (stopping a tick short of it, past which the buy is refused anyway),
 * away from it for No, which is also quoted with the window's time gone. Near the level
 * this is several percent of the cost; far from it, almost nothing, so the fixed
 * percentage then sets the bound. The bound is only a ceiling the buyer accepts: the
 * program charges its own quote at the price it reads.
 */
export function adverseUnitPrice(
  spot: bigint,
  key: MarketKey,
  side: Side,
  sigmaBps: number,
  seconds: bigint,
  pricing: PricingParams,
  busy: boolean,
): bigint {
  const window = Number(PRICE_MOVE_WINDOW_SECS) / Number(SECONDS_PER_YEAR);
  const ppm = BigInt(Math.ceil(PRICE_MOVE_SIGMAS * (sigmaBps / 10_000) * Math.sqrt(window) * 1e6));
  const towardLevel = side === Side.Yes;
  const rises = (key.direction === Direction.Up) === towardLevel;
  let moved = (spot * (rises ? 1_000_000n + ppm : 1_000_000n - ppm)) / 1_000_000n;
  if (towardLevel) {
    if (key.direction === Direction.Up && moved >= key.level) moved = key.level - 1n;
    if (key.direction === Direction.Down && moved <= key.level) moved = key.level + 1n;
  }
  const secs = towardLevel ? seconds : seconds > PRICE_MOVE_WINDOW_SECS ? seconds - PRICE_MOVE_WINDOW_SECS : 1n;
  const q = quote(moved, key.level, sigmaBps, secs, pricing, busy);
  if (side === Side.No) return q.noPrice;
  const maxYes = fromBps(pricing.maxYesPriceBps);
  return q.yesPrice < maxYes ? q.yesPrice : maxYes;
}

/**
 * The most a distributor may take, in basis points of the premium: this app, or a venue
 * that embeds Airbag cover next to its own positions. Above it the client refuses to build
 * the buy, so a misconfigured integrator cannot quietly overcharge.
 */
export const MAX_DISTRIBUTION_FEE_BPS = 500;
const USDC_DECIMALS = 6;

/**
 * The distribution fee on a premium, rounded up to a whole base unit like every other cost.
 * The pool's spread is the liquidity providers' income and lives in the program; this fee is
 * the distributor's, and rides in the same transaction as the buy, after it, so a buy that
 * fails takes no fee.
 */
export function distributionFee(premium: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_DISTRIBUTION_FEE_BPS) {
    throw new RangeError(`fee must be a whole number of basis points from 0 to ${MAX_DISTRIBUTION_FEE_BPS}, got ${bps}`);
  }
  if (premium < 0n) throw new RangeError('premium must not be negative');
  return (premium * BigInt(bps) + 9_999n) / 10_000n;
}

/** Of `amount` a buyer wants to spend in all, the most that may go to the premium so premium plus fee fits. */
export function premiumBudget(amount: bigint, bps: number): bigint {
  distributionFee(0n, bps);
  if (amount <= 0n) return 0n;
  let premium = (amount * 10_000n) / (10_000n + BigInt(bps));
  while (premium > 0n && premium + distributionFee(premium, bps) > amount) premium -= 1n;
  return premium;
}

export type BuyRequest = {
  buyer: TransactionSigner;
  addrs: AirbagAddresses;
  key: MarketKey;
  side: Side;
  shares: bigint;
  maxCost: bigint;
  /** The Pyth account the quote was read from. */
  priceAccount: Address;
  createMarket: boolean;
  openPosition: boolean;
  /** Create the buyer's USDC account in the same transaction. */
  createUsdcAccount?: boolean;
  /** A distribution fee, paid from the buyer's USDC to this token account after the buy. */
  fee?: { usdcAccount: Address; amount: bigint };
};

export async function marketAndPosition(addrs: AirbagAddresses, key: MarketKey, holder: Address) {
  const [market] = await findMarketPda(addrs.asset, key.level, key.deadline, key.direction);
  const [position] = await findPositionPda({ market, holder });
  return { market, position };
}

/** Every instruction a buy needs, in order: market, position, the buy itself, then any distribution fee. */
export async function buyInstructions(r: BuyRequest): Promise<Instruction[]> {
  const a = r.addrs;
  const { market, position } = await marketAndPosition(a, r.key, r.buyer.address);
  const [buyerUsdc] = await findAssociatedTokenPda({ owner: r.buyer.address, mint: a.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const instructions: Instruction[] = [];
  if (r.createUsdcAccount) {
    instructions.push(
      getCreateAssociatedTokenIdempotentInstruction({ payer: r.buyer, ata: buyerUsdc, owner: r.buyer.address, mint: a.usdcMint }),
    );
  }
  if (r.createMarket) {
    instructions.push(
      getUserCreateMarketInstruction({
        creator: r.buyer,
        pool: a.pool,
        asset: a.asset,
        priceUpdate: r.priceAccount,
        market,
        eventAuthority: a.eventAuthority,
        program: AIRBAG_PROGRAM_ADDRESS,
        level: r.key.level,
        deadline: r.key.deadline,
        direction: r.key.direction,
      }),
    );
  }
  if (r.openPosition) {
    instructions.push(getUserOpenPositionInstruction({ holder: r.buyer, market, position }));
  }
  instructions.push(
    getUserBuyInstruction({
      buyer: r.buyer,
      pool: a.pool,
      asset: a.asset,
      market,
      position,
      priceUpdate: r.priceAccount,
      buyerUsdc,
      vault: a.vault,
      eventAuthority: a.eventAuthority,
      program: AIRBAG_PROGRAM_ADDRESS,
      side: r.side,
      shares: r.shares,
      maxCost: r.maxCost,
    }),
  );
  if (r.fee && r.fee.amount > 0n) {
    instructions.push(
      getTransferCheckedInstruction({
        source: buyerUsdc,
        mint: a.usdcMint,
        destination: r.fee.usdcAccount,
        authority: r.buyer,
        amount: r.fee.amount,
        decimals: USDC_DECIMALS,
      }),
    );
  }
  return instructions;
}
