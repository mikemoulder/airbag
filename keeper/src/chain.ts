// Everything the keeper reads from chain, in one snapshot: the pool's markets and open
// positions, the pool and asset parameters, and the validator's clock.

import {
  type Address,
  type Base58EncodedBytes,
  type GetMultipleAccountsApi,
  type GetProgramAccountsApi,
  type ReadonlyUint8Array,
  type Rpc,
  fetchEncodedAccounts,
  getBase58Decoder,
  getBase64Encoder,
} from '@solana/kit';
import { SYSVAR_CLOCK_ADDRESS, getSysvarClockDecoder } from '@solana/sysvars';

import {
  AIRBAG_PROGRAM_ADDRESS,
  type AirbagAddresses,
  type Asset,
  MARKET_DISCRIMINATOR,
  POSITION_DISCRIMINATOR,
  type Pool,
  getAssetDecoder,
  getMarketDecoder,
  getPoolDecoder,
  getPositionDecoder,
} from '@airbag/client';

import type { Book, BookMarket, BookPosition, Rules } from './planner';

export type ChainRpc = Rpc<GetMultipleAccountsApi & GetProgramAccountsApi>;

export type Snapshot = Book & {
  pool: Pool;
  asset: Asset;
  rules: Rules;
  /** Validator clock when read, and this machine's clock at the same moment. */
  chainTime: bigint;
  readAtMs: number;
};

const base58 = getBase58Decoder();
const base64 = getBase64Encoder();

async function programAccounts(
  rpc: ChainRpc,
  discriminator: ReadonlyUint8Array,
  extra: { offset: bigint; bytes: string }[],
) {
  const filters = [{ offset: 0n, bytes: base58.decode(discriminator) }, ...extra].map((f) => ({
    memcmp: { offset: f.offset, bytes: f.bytes as Base58EncodedBytes, encoding: 'base58' as const },
  }));
  const accounts = await rpc
    .getProgramAccounts(AIRBAG_PROGRAM_ADDRESS, { encoding: 'base64', commitment: 'confirmed', filters })
    .send();
  return accounts.map(({ pubkey, account }) => ({ address: pubkey, bytes: base64.encode(account.data[0]) }));
}

export async function readSnapshot(rpc: ChainRpc, addrs: AirbagAddresses): Promise<Snapshot> {
  // Three requests: markets, positions, and pool + asset + clock together.
  const [rawMarkets, rawPositions, [poolRaw, assetRaw, clockRaw]] = await Promise.all([
    // Market layout: discriminator, then pool at offset 8.
    programAccounts(rpc, MARKET_DISCRIMINATOR, [{ offset: 8n, bytes: addrs.pool }]),
    programAccounts(rpc, POSITION_DISCRIMINATOR, []),
    fetchEncodedAccounts(rpc, [addrs.pool, addrs.asset, SYSVAR_CLOCK_ADDRESS], { commitment: 'confirmed' }),
  ]);
  const readAtMs = Date.now();
  if (!poolRaw.exists || !assetRaw.exists || !clockRaw.exists) throw new Error('pool, asset or clock account missing');
  const pool = getPoolDecoder().decode(poolRaw.data);
  const asset = getAssetDecoder().decode(assetRaw.data);
  const clock = getSysvarClockDecoder().decode(clockRaw.data);

  const marketDecoder = getMarketDecoder();
  const markets: BookMarket[] = rawMarkets.map((m) => ({ address: m.address, data: marketDecoder.decode(m.bytes) }));
  const known = new Set(markets.map((m) => m.address));

  const positionDecoder = getPositionDecoder();
  const positions = new Map<Address, BookPosition[]>();
  for (const raw of rawPositions) {
    const data = positionDecoder.decode(raw.bytes);
    if (!known.has(data.market)) continue;
    const list = positions.get(data.market) ?? [];
    list.push({ address: raw.address, data });
    positions.set(data.market, list);
  }

  return {
    markets,
    positions,
    pool,
    asset,
    rules: {
      assetExponent: asset.exponent,
      maxConfBps: pool.params.maxConfBps,
      settleGraceSecs: pool.params.settleGraceSecs,
      challengeSecs: pool.params.challengeSecs,
    },
    chainTime: BigInt(clock.unixTimestamp),
    readAtMs,
  };
}

/** Chain time now, extrapolated from the last snapshot's validator clock. */
export function chainNow(snapshot: Snapshot): bigint {
  return snapshot.chainTime + BigInt(Math.floor((Date.now() - snapshot.readAtMs) / 1000));
}
