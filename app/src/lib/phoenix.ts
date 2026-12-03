import 'server-only';

// Phoenix perps, read-only, for Protect. Open positions come from Phoenix's public REST
// API. Liquidation prices come from Hawkeye, Phoenix's own risk view, simulated against
// mainnet: the margin math Phoenix's liquidator runs, cross-margin included, not an
// estimate of ours. Everything Phoenix returns is untrusted input and parsed field by
// field; a position that fails a check is dropped, never guessed at.

import { type Authority, type Symbol as PhoenixSymbol, createPhoenixClient } from '@ellipsis-labs/rise';
import { address } from '@solana/kit';

import { ticksToLevel as toLevel } from './cover';
import type { LiquidationStatus, OtherPosition, PerpSide, ProtectPosition, ProtectView } from './protect-types';

const ticksToLevel = (ticks: bigint, c: MarketConfig) => toLevel(ticks, c.tickSize, c.baseLotsDecimals);

export const PHOENIX_API = 'https://perp-api.phoenix.trade';
/** Hawkeye simulates on mainnet. Never the app's devnet RPC. */
const MAINNET_RPC = process.env.PHOENIX_RPC_URL || 'https://api.mainnet-beta.solana.com';
const TIMEOUT_MS = 8_000;
/** Airbag lists SOL only; Phoenix calls the SOL perp "SOL". */
const COVERED = 'SOL';
const MAX_SIMULATIONS = 6;

function withTimeout<T>(work: Promise<T>, what: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} took over ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS)),
  ]);
}

async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`${PHOENIX_API}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  if (!res.ok) throw new Error(`Phoenix ${path.split('?')[0]} answered ${res.status}`);
  return res.json();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function decimal(v: unknown): number | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function smallInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 256 ? v : null;
}

// ---- market config: what converts Phoenix ticks and lots to dollars

type MarketConfig = { tickSize: bigint; baseLotsDecimals: number };
let solConfig: { at: number; config: MarketConfig } | null = null;

async function marketConfig(): Promise<MarketConfig> {
  if (solConfig && Date.now() - solConfig.at < 10 * 60_000) return solConfig.config;
  const m = await getJson(`/v1/view/exchange/market/${COVERED}`);
  if (!isObject(m) || m.symbol !== COVERED) throw new Error('Phoenix market config has an unexpected shape');
  const tick = m.tickSize;
  const decimals = m.baseLotsDecimals;
  if (typeof tick !== 'number' || !Number.isInteger(tick) || tick <= 0) throw new Error('Phoenix tick size is invalid');
  if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < -2 || decimals > 9)
    throw new Error('Phoenix base lot decimals are invalid');
  const config = { tickSize: BigInt(tick), baseLotsDecimals: decimals };
  solConfig = { at: Date.now(), config };
  return config;
}

const levelToUsd = (level: bigint) => Number(level) / 1e8;
/** Sizes and dollars arrive as decimal strings; subtraction leaves float noise behind. */
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const quoteLotsToUsd = (lots: bigint) => Number(lots) / 1e6;

// ---- positions over REST

type RawPosition = {
  id: string;
  symbol: string;
  side: PerpSide;
  traderPdaIndex: number;
  subaccount: number;
  size: number;
  entry: number;
  openedAt: string;
};

function parsePosition(p: unknown, wallet: string): RawPosition | null {
  if (!isObject(p) || p.userPubkey !== wallet || p.status !== 'open') return null;
  const side = p.side === 'long' || p.side === 'short' ? p.side : null;
  const pda = smallInt(p.traderPdaIndex);
  const sub = smallInt(p.subaccountIndex);
  const entrySize = decimal(p.entrySize);
  const exitSize = decimal(p.exitSize) ?? 0;
  const entry = decimal(p.avgEntryPrice);
  if (!side || pda === null || sub === null || entrySize === null || entry === null || entry <= 0) return null;
  if (typeof p.marketSymbol !== 'string' || !/^[A-Za-z0-9._-]{1,16}$/.test(p.marketSymbol)) return null;
  const size = round(entrySize - exitSize, 6);
  if (!(size > 0)) return null;
  return {
    id: typeof p.positionId === 'string' ? p.positionId.slice(0, 64) : `${p.marketSymbol}-${sub}`,
    symbol: p.marketSymbol,
    side,
    traderPdaIndex: pda,
    subaccount: sub,
    size,
    entry,
    openedAt: typeof p.openedAt === 'string' ? p.openedAt.slice(0, 32) : '',
  };
}

async function openPositions(wallet: string): Promise<{ positions: RawPosition[]; truncated: boolean }> {
  const body = await getJson(`/v1/users/${wallet}/positions?traderPdaIndex=0&status=open`);
  if (!isObject(body) || !Array.isArray(body.data)) throw new Error('Phoenix positions have an unexpected shape');
  const positions = body.data.map((p) => parsePosition(p, wallet)).filter((p): p is RawPosition => p !== null);
  return { positions, truncated: body.hasMore === true };
}

// ---- liquidation prices from Hawkeye

type Phoenix = ReturnType<typeof createPhoenixClient>;
let phoenix: Promise<Phoenix> | null = null;

function hawkeye(): Promise<Phoenix> {
  phoenix ??= (async () => {
    const client = createPhoenixClient({ apiUrl: PHOENIX_API, rpcUrl: MAINNET_RPC, ws: false });
    await withTimeout(client.exchange.ready(), 'Loading Phoenix markets');
    return client;
  })().catch((error) => {
    phoenix = null; // try again on the next request
    throw error;
  });
  return phoenix;
}

const STATUSES: LiquidationStatus[] = ['found', 'already_liquidatable', 'no_price_in_bounds', 'no_position'];

async function liquidation(wallet: string, p: RawPosition, c: MarketConfig): Promise<ProtectPosition> {
  const base: ProtectPosition = {
    ...p,
    status: 'error',
    mark: null,
    liquidation: null,
    liquidationLevel: null,
    collateral: null,
    maintenance: null,
    lossToLiquidation: null,
    hawkeyeMs: null,
    computeUnits: null,
  };
  const started = Date.now();
  try {
    const client = await hawkeye();
    const sim = await withTimeout(
      client.rpc.hawkeye.viewLiquidationPrice({
        authority: address(wallet) as Authority,
        traderPdaIndex: p.traderPdaIndex,
        traderSubaccountIndex: p.subaccount,
        symbol: COVERED as PhoenixSymbol,
      }),
      'Hawkeye',
    );
    const d = sim.returnData?.decoded;
    if (sim.err || !d || d.kind !== 'view_liquidation_price') return { ...base, hawkeyeMs: Date.now() - started };
    const status = STATUSES.find((s) => s === d.status.label) ?? 'error';
    const side = d.side.label === 'long' || d.side.label === 'short' ? d.side.label : p.side;
    const mark = d.markPriceTicks > 0n ? levelToUsd(ticksToLevel(d.markPriceTicks, c)) : null;
    const level = status === 'found' && d.liquidationPriceTicks > 0n ? ticksToLevel(d.liquidationPriceTicks, c) : null;
    const liq = level === null ? null : levelToUsd(level);
    return {
      ...base,
      side,
      status,
      mark,
      liquidation: liq,
      liquidationLevel: level === null ? null : level.toString(),
      collateral: quoteLotsToUsd(d.effectiveCollateralQuoteLots),
      maintenance: quoteLotsToUsd(d.maintenanceMarginQuoteLots),
      lossToLiquidation: liq !== null && mark !== null ? round(Math.abs(liq - mark) * p.size, 2) : null,
      hawkeyeMs: Date.now() - started,
      computeUnits: sim.unitsConsumed,
    };
  } catch {
    return { ...base, hawkeyeMs: Date.now() - started };
  }
}

// ---- the view

/** A wallet's Phoenix positions, live. Throws when Phoenix cannot be read at all. */
export async function protectView(wallet: string): Promise<ProtectView> {
  const fetchedAt = new Date().toISOString();
  const [{ positions, truncated }, config] = await Promise.all([openPositions(wallet), marketConfig()]);
  const sol = positions.filter((p) => p.symbol === COVERED).slice(0, MAX_SIMULATIONS);
  const others: OtherPosition[] = positions
    .filter((p) => p.symbol !== COVERED)
    .map((p) => ({ symbol: p.symbol, side: p.side, size: p.size }));
  const covered = await Promise.all(sol.map((p) => liquidation(wallet, p, config)));
  if (covered.length > 0 && covered.every((p) => p.status === 'error')) {
    throw new Error('Hawkeye did not answer for any position');
  }
  return { wallet, source: 'live', fetchedAt, positions: covered, others, truncated };
}
