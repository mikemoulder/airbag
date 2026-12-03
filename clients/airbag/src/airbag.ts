/**
 * Airbag-specific helpers around the generated client: deployment constants, the PDAs
 * whose seeds come from instruction arguments (which Codama cannot derive), the Pyth
 * PriceUpdateV2 reader the keeper and the app share, and event extraction.
 */

import {
  type Address,
  type ReadonlyUint8Array,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Encoder,
  getI64Encoder,
  getProgramDerivedAddress,
  getUtf8Encoder,
} from '@solana/kit';

import {
  AIRBAG_PROGRAM_ADDRESS,
  AirbagEvent,
  Direction,
  findPoolPda,
  findShareMintPda,
  findTestUsdcMintPda,
  findVaultPda,
  identifyAirbagEvent,
  parseBoughtEvent,
  parseClaimedEvent,
  parseLiquidityAddedEvent,
  parseLiquidityRemovedEvent,
  parseMarketCreatedEvent,
  parsePoolInitializedEvent,
  parsePoolStateChangedEvent,
  parseResolvedNoEvent,
  parseTouchCorrectedEvent,
  parseTouchProvenEvent,
  parseVolatilitySetEvent,
} from './generated';
import { AIRBAG_ERRORS } from './errors';

/** Pyth's receiver program: owner of every price account it has verified. */
export const PYTH_RECEIVER = address('rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ');
/** Pyth's sponsored SOL/USD PriceUpdateV2 on devnet, refreshed about every 30 s. */
export const PYTH_SOL_USD_DEVNET = address('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');
export const SOL_USD_FEED_HEX = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
export const SOL_USD_FEED_ID = hexToBytes(SOL_USD_FEED_HEX);
/** SOL/USD prices and levels are integers at exponent -8. */
export const SOL_EXPONENT = -8;
/** Levels sit on a $0.01 grid. */
export const SOL_LEVEL_TICK = 1_000_000n;
export const DEADLINE_GRID_SECS = 300n;
export const MIN_MARKET_SECS = 300n;
export const MAX_MARKET_SECS = 7n * 86_400n;
export const USDC_DECIMALS = 6;
export const LP_SHARE_DECIMALS = 9;
/** A winning share pays one USDC base unit, so $1 of payout is 1_000_000 shares. */
export const SHARES_PER_USD = 1_000_000n;
/** Genesis hash of devnet. Scripts that sign refuse to run against any other cluster. */
export const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(bytes: ReadonlyUint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const utf8 = getUtf8Encoder();
const addressEncoder = getAddressEncoder();
const i64 = getI64Encoder();

export async function findAssetPda(pool: Address, feedId: ReadonlyUint8Array = SOL_USD_FEED_ID) {
  return getProgramDerivedAddress({
    programAddress: AIRBAG_PROGRAM_ADDRESS,
    seeds: [utf8.encode('asset'), addressEncoder.encode(pool), feedId],
  });
}

export async function findMarketPda(asset: Address, level: bigint, deadline: bigint, direction: Direction) {
  return getProgramDerivedAddress({
    programAddress: AIRBAG_PROGRAM_ADDRESS,
    seeds: [
      utf8.encode('market'),
      addressEncoder.encode(asset),
      i64.encode(level),
      i64.encode(deadline),
      new Uint8Array([direction === Direction.Up ? 0 : 1]),
    ],
  });
}

export async function findEventAuthorityPda() {
  return getProgramDerivedAddress({
    programAddress: AIRBAG_PROGRAM_ADDRESS,
    seeds: [utf8.encode('__event_authority')],
  });
}

/** Every fixed address of the devnet deployment, derived from the test USDC mint. */
export type AirbagAddresses = {
  program: Address;
  usdcMint: Address;
  pool: Address;
  vault: Address;
  shareMint: Address;
  asset: Address;
  eventAuthority: Address;
};

export async function airbagAddresses(usdcMint?: Address): Promise<AirbagAddresses> {
  const mint = usdcMint ?? (await findTestUsdcMintPda())[0];
  const [pool] = await findPoolPda({ usdcMint: mint });
  const [[vault], [shareMint], [asset], [eventAuthority]] = await Promise.all([
    findVaultPda({ pool }),
    findShareMintPda({ pool }),
    findAssetPda(pool),
    findEventAuthorityPda(),
  ]);
  return { program: AIRBAG_PROGRAM_ADDRESS, usdcMint: mint, pool, vault, shareMint, asset, eventAuthority };
}

/** Levels on the grid nearest to a price. */
export function roundToTick(price: bigint, tick: bigint = SOL_LEVEL_TICK): bigint {
  return ((price + tick / 2n) / tick) * tick;
}

/** The next deadline on the 5-minute grid at least `minSecs` from now. */
export function gridDeadline(nowSecs: bigint, minSecs: bigint): bigint {
  const target = nowSecs + minSecs;
  return ((target + DEADLINE_GRID_SECS - 1n) / DEADLINE_GRID_SECS) * DEADLINE_GRID_SECS;
}

// ---- Pyth --------------------------------------------------------------------------

/** sha256("account:PriceUpdateV2")[..8] */
const PRICE_UPDATE_V2_DISCRIMINATOR = [34, 241, 35, 99, 157, 126, 244, 205];

export type PythPrice = {
  feedId: string;
  price: bigint;
  conf: bigint;
  exponent: number;
  publishTime: bigint;
  /** Whether every guardian signature was checked (the program requires it). */
  fullyVerified: boolean;
};

/**
 * Reads a PriceUpdateV2 the same way the program does. Returns null for an account the
 * program would reject outright (wrong owner, wrong type, malformed).
 */
export function readPriceUpdate(owner: Address, data: ReadonlyUint8Array): PythPrice | null {
  if (owner !== PYTH_RECEIVER || data.length < 101) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== PRICE_UPDATE_V2_DISCRIMINATOR[i]) return null;
  const level = data[40];
  if (level !== 0 && level !== 1) return null;
  // Partial verification carries one more byte (num_signatures) before the message.
  const m = level === 1 ? 41 : 42;
  if (data.length < m + 84) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    feedId: bytesToHex(data.slice(m, m + 32)),
    price: view.getBigInt64(m + 32, true),
    conf: view.getBigUint64(m + 40, true),
    exponent: view.getInt32(m + 48, true),
    publishTime: view.getBigInt64(m + 52, true),
    fullyVerified: level === 1,
  };
}

/** A price as dollars, for display. */
export function priceToNumber(price: bigint, exponent: number = SOL_EXPONENT): number {
  return Number(price) * 10 ** exponent;
}

// ---- events ------------------------------------------------------------------------

/** Anchor's event-CPI tag: sha256("anchor:event")[..8], as emitted by `emit_cpi!`. */
const EVENT_IX_TAG = [0xe4, 0x45, 0xa5, 0x2e, 0x51, 0xcb, 0x9a, 0x1d];

const parsers = {
  [AirbagEvent.Bought]: parseBoughtEvent,
  [AirbagEvent.Claimed]: parseClaimedEvent,
  [AirbagEvent.LiquidityAdded]: parseLiquidityAddedEvent,
  [AirbagEvent.LiquidityRemoved]: parseLiquidityRemovedEvent,
  [AirbagEvent.MarketCreated]: parseMarketCreatedEvent,
  [AirbagEvent.PoolInitialized]: parsePoolInitializedEvent,
  [AirbagEvent.PoolStateChanged]: parsePoolStateChangedEvent,
  [AirbagEvent.ResolvedNo]: parseResolvedNoEvent,
  [AirbagEvent.TouchCorrected]: parseTouchCorrectedEvent,
  [AirbagEvent.TouchProven]: parseTouchProvenEvent,
  [AirbagEvent.VolatilitySet]: parseVolatilitySetEvent,
} as const;

export type DecodedEvent =
  | { name: 'Bought'; data: ReturnType<typeof parseBoughtEvent> }
  | { name: 'Claimed'; data: ReturnType<typeof parseClaimedEvent> }
  | { name: 'LiquidityAdded'; data: ReturnType<typeof parseLiquidityAddedEvent> }
  | { name: 'LiquidityRemoved'; data: ReturnType<typeof parseLiquidityRemovedEvent> }
  | { name: 'MarketCreated'; data: ReturnType<typeof parseMarketCreatedEvent> }
  | { name: 'PoolInitialized'; data: ReturnType<typeof parsePoolInitializedEvent> }
  | { name: 'PoolStateChanged'; data: ReturnType<typeof parsePoolStateChangedEvent> }
  | { name: 'ResolvedNo'; data: ReturnType<typeof parseResolvedNoEvent> }
  | { name: 'TouchCorrected'; data: ReturnType<typeof parseTouchCorrectedEvent> }
  | { name: 'TouchProven'; data: ReturnType<typeof parseTouchProvenEvent> }
  | { name: 'VolatilitySet'; data: ReturnType<typeof parseVolatilitySetEvent> };

/**
 * Decodes the data of an inner instruction that `emit_cpi!` sent to the program itself.
 * Returns null for anything else.
 */
export function decodeEventInstruction(data: ReadonlyUint8Array): DecodedEvent | null {
  if (data.length < 16) return null;
  for (let i = 0; i < 8; i++) if (data[i] !== EVENT_IX_TAG[i]) return null;
  const body = data.slice(8);
  try {
    const kind = identifyAirbagEvent(body);
    const name = AirbagEvent[kind] as DecodedEvent['name'];
    return { name, data: parsers[kind](body) } as DecodedEvent;
  } catch {
    return null;
  }
}

/** The parts of a getTransaction response (encoding json) that events are read from. */
export type TransactionWithEvents = {
  transaction: { message: { accountKeys: readonly Address[] } };
  meta: {
    err: unknown;
    innerInstructions?: readonly { instructions: readonly { programIdIndex: number; accounts: readonly number[]; data: string }[] }[] | null;
    loadedAddresses?: { writable: readonly Address[]; readonly: readonly Address[] } | null;
  } | null;
};

/**
 * The Airbag events a confirmed transaction emitted, in order. Only inner instructions
 * from the program to itself, passing its event authority, count: that PDA can sign only
 * inside the program, so a lookalike instruction from anywhere else cannot forge a
 * receipt. A failed transaction emitted nothing.
 */
export function eventsFromTransaction(tx: TransactionWithEvents, eventAuthority: Address): DecodedEvent[] {
  if (!tx.meta || tx.meta.err) return [];
  const keys = [
    ...tx.transaction.message.accountKeys,
    ...(tx.meta.loadedAddresses?.writable ?? []),
    ...(tx.meta.loadedAddresses?.readonly ?? []),
  ];
  const base58 = getBase58Encoder();
  const events: DecodedEvent[] = [];
  for (const group of tx.meta.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      if (keys[ix.programIdIndex] !== AIRBAG_PROGRAM_ADDRESS) continue;
      if (ix.accounts.length !== 1 || keys[ix.accounts[0]] !== eventAuthority) continue;
      const event = decodeEventInstruction(base58.encode(ix.data));
      if (event) events.push(event);
    }
  }
  return events;
}

export const addressDecoder = getAddressDecoder();

// ---- errors ------------------------------------------------------------------------

export type ExplainedError = {
  /** The program's own message when the failure is an Airbag error, else the RPC's. */
  message: string;
  /** Airbag error name, such as SlippageExceeded, when there is one. */
  name?: string;
  code?: number;
  logs?: string[];
};

const CUSTOM_ERROR_LOG = /custom program error: 0x([0-9a-f]+)/i;

/**
 * Finds the program error inside whatever Kit threw: a failed simulation, a failed
 * preflight or a failed plan, each wrapping the next in `cause` or in `context`.
 */
export function explainError(error: unknown): ExplainedError {
  let code: number | undefined;
  let logs: string[] | undefined;
  const seen = new Set<unknown>();
  const visit = (e: unknown, depth: number): void => {
    if (!e || typeof e !== 'object' || seen.has(e) || depth > 8) return;
    seen.add(e);
    const context = (e as { context?: Record<string, unknown> }).context;
    if (context) {
      if (typeof context.code === 'number' && AIRBAG_ERRORS[context.code]) code ??= context.code;
      if (Array.isArray(context.logs)) logs ??= context.logs as string[];
      visit(context.transactionPlanResult, depth + 1);
      visit(context.error, depth + 1);
    }
    visit((e as { error?: unknown }).error, depth + 1);
    visit((e as { cause?: unknown }).cause, depth + 1);
  };
  visit(error, 0);
  if (code === undefined && logs) {
    for (const line of logs) {
      const m = CUSTOM_ERROR_LOG.exec(line);
      if (m && AIRBAG_ERRORS[parseInt(m[1], 16)]) code = parseInt(m[1], 16);
    }
  }
  if (code !== undefined) {
    const known = AIRBAG_ERRORS[code];
    return { message: known.message, name: known.name, code, logs };
  }
  return { message: error instanceof Error ? error.message : String(error), logs };
}
