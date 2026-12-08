// What /api/protect/[wallet] returns: a wallet's open Phoenix perps, each SOL position
// with the price Phoenix liquidates it at. Plain numbers for display; the level an Airbag
// market would use is exact, in Pyth units (exponent -8), as a decimal string.

export type PerpSide = 'long' | 'short';

/** Hawkeye's answer for one position, plus 'error' when the simulation failed. */
export type LiquidationStatus = 'found' | 'already_liquidatable' | 'no_price_in_bounds' | 'no_position' | 'error';

export type ProtectPosition = {
  id: string;
  symbol: string;
  side: PerpSide;
  traderPdaIndex: number;
  subaccount: number;
  /** Open size in SOL. */
  size: number;
  /** Average entry, USD per SOL. */
  entry: number;
  openedAt: string;
  status: LiquidationStatus;
  /** Phoenix's mark price when Hawkeye ran, USD per SOL. */
  mark: number | null;
  /** Where Phoenix liquidates the position, USD per SOL. */
  liquidation: number | null;
  /** The same price in Pyth units (exponent -8), exact, as a decimal string. */
  liquidationLevel: string | null;
  /** The subaccount's collateral after unrealized PnL, USD. */
  collateral: number | null;
  /** Equity the subaccount must keep, USD; below it Phoenix liquidates. */
  maintenance: number | null;
  /** What the position loses between the mark price and the liquidation price, USD. */
  lossToLiquidation: number | null;
  /** How long Hawkeye's simulation took, and what it cost on chain. */
  hawkeyeMs: number | null;
  computeUnits: number | null;
};

export type OtherPosition = { symbol: string; side: PerpSide; size: number };

export type ProtectView = {
  wallet: string;
  /** 'recorded' means Phoenix could not be reached and this is a saved live answer. */
  source: 'live' | 'recorded';
  /** When the Phoenix reads were made, ISO 8601. */
  fetchedAt: string;
  positions: ProtectPosition[];
  /** Open positions in markets Airbag does not list. */
  others: OtherPosition[];
  /** True when Phoenix had more positions than one page holds. */
  truncated: boolean;
  note?: string;
};

/**
 * Public Phoenix traders with open SOL positions, found from the signers of recent Phoenix
 * program transactions. Positions change, so the page opens on the first that Hawkeye still gives
 * a liquidation price (Dec 8: a 2.65 SOL long at $29.54, then shorts with deep collateral, which
 * stay coverable longest; the Dec 3 pair had added margin until no price was left in bounds).
 */
export const SAMPLE_WALLETS = [
  'ExBBZcTFEL1CYXbF88C5mUMeT7y6PwSEMy6kRVnZUhwH',
  'EibQ2VYpzj18qSdEBkmxWVzde7FzamTxVG9rZyY689Yj',
  'sp1nLqqjVZ1kTusFjJmHp1xHDpH6M4F7KXCr1iJ3xpX',
  '6qmpC6JnxSQiEpGyqjhDX9JupB6amm55jBZf2iJrssuv',
  'J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH',
] as const;
