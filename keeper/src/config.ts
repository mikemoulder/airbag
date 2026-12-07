// Keeper settings from the root .env (see .env.example). Only the RPC URL and the
// keypair path matter in practice; the rest have defaults tuned for devnet.

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const envFile = new URL('../../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const home = (p: string) => (p.startsWith('~/') ? `${homedir()}${p.slice(1)}` : p);
const num = (key: string, fallback: number) => {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const stateDir = process.env.KEEPER_STATE_DIR
  ? pathToFileURL(`${path.resolve(home(process.env.KEEPER_STATE_DIR))}/`)
  : new URL('../.state/', import.meta.url);

export const config = {
  rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
  /** Derived from rpcUrl when unset (https -> wss). */
  rpcSubscriptionsUrl: process.env.SOLANA_WS_URL || undefined,
  keypairPath: home(process.env.KEEPER_KEYPAIR_PATH || '~/.config/solana/airbag-keeper.json'),
  /** Chain snapshot period; a transaction mentioning the program also triggers one. */
  bookRefreshMs: num('KEEPER_BOOK_REFRESH_MS', 10_000),
  /** Backup poll of the Pyth account, for when the websocket goes quiet. */
  pricePollMs: num('KEEPER_PRICE_POLL_MS', 5_000),
  /** The poll stays idle until the subscription has been silent this long (devnet updates every ~32 s). */
  priceQuietMs: num('KEEPER_PRICE_QUIET_MS', 40_000),
  /** Payouts per transaction. */
  claimBatch: num('KEEPER_CLAIM_BATCH', 6),
  /** Volatility half-life: about a hundred five-minute returns carry the weight, so the
   * estimate's sampling error (about 7%) sits inside the 10% change the keeper waits for. */
  volHalfLifeSecs: num('KEEPER_VOL_HALF_LIFE_SECS', 10_800),
  /** The fast estimate's half-life: the pool's volatility is the larger of the two, so it rises
   * within the hour a crash starts and decays at the slow pace (scripts/pricing-study.ts). */
  volFastHalfLifeSecs: num('KEEPER_VOL_FAST_HALF_LIFE_SECS', 1_800),
  /** Annualized volatility to start from when no saved estimate exists (0.65 = 65%); else the on-chain value. */
  volSeed: num('KEEPER_VOL_SEED', 0) || null,
  /** Where the keeper keeps what it learned. A second keeper on another network (the
   * Surfpool test) points this elsewhere so it never overwrites the devnet keeper's. */
  metricsPath: new URL('metrics.json', stateDir),
  volStatePath: new URL('volatility.json', stateDir),
};
