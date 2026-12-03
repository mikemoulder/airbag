/**
 * The pool's markets and positions, read with getProgramAccounts and filtered on the
 * RPC node by the account discriminator and one field at a fixed offset:
 *
 *   Market    discriminator, then the pool at offset 8
 *   Position  discriminator, the market at offset 8, the holder at offset 40
 *
 * Every account is decoded with the Codama decoder, which checks its discriminator and
 * length again, so a node that ignores the filters cannot slip a foreign account in.
 */

import {
  type Address,
  type Base58EncodedBytes,
  type GetProgramAccountsApi,
  type ReadonlyUint8Array,
  type Rpc,
  getBase58Decoder,
  getBase64Encoder,
} from '@solana/kit';

import {
  AIRBAG_PROGRAM_ADDRESS,
  MARKET_DISCRIMINATOR,
  type Market,
  POSITION_DISCRIMINATOR,
  type Position,
  getMarketDecoder,
  getPositionDecoder,
} from './generated';

export type ProgramAccount<T> = { address: Address; data: T };

const base58 = getBase58Decoder();
const base64 = getBase64Encoder();

async function programAccounts(
  rpc: Rpc<GetProgramAccountsApi>,
  discriminator: ReadonlyUint8Array,
  fields: { offset: bigint; bytes: string }[],
): Promise<{ address: Address; bytes: ReadonlyUint8Array }[]> {
  const filters = [{ offset: 0n, bytes: base58.decode(discriminator) }, ...fields].map((f) => ({
    memcmp: { offset: f.offset, bytes: f.bytes as Base58EncodedBytes, encoding: 'base58' as const },
  }));
  const accounts = await rpc
    .getProgramAccounts(AIRBAG_PROGRAM_ADDRESS, { encoding: 'base64', commitment: 'confirmed', filters })
    .send();
  return accounts.map(({ pubkey, account }) => ({ address: pubkey, bytes: base64.encode(account.data[0]) }));
}

function decodeAll<T>(raw: { address: Address; bytes: ReadonlyUint8Array }[], decode: (b: ReadonlyUint8Array) => T) {
  const out: ProgramAccount<T>[] = [];
  for (const r of raw) {
    try {
      out.push({ address: r.address, data: decode(r.bytes) });
    } catch {
      // Not a well-formed account of this type: skip it rather than fail the whole read.
    }
  }
  return out;
}

/** Every market of a pool, open and resolved. */
export async function fetchMarkets(rpc: Rpc<GetProgramAccountsApi>, pool: Address): Promise<ProgramAccount<Market>[]> {
  const raw = await programAccounts(rpc, MARKET_DISCRIMINATOR, [{ offset: 8n, bytes: pool }]);
  const decoder = getMarketDecoder();
  return decodeAll(raw, (b) => decoder.decode(b));
}

/** Positions not yet claimed, filtered by holder or market (or all when neither is given). */
export async function fetchPositions(
  rpc: Rpc<GetProgramAccountsApi>,
  by: { holder?: Address; market?: Address } = {},
): Promise<ProgramAccount<Position>[]> {
  const fields = [
    ...(by.market ? [{ offset: 8n, bytes: by.market as string }] : []),
    ...(by.holder ? [{ offset: 40n, bytes: by.holder as string }] : []),
  ];
  const raw = await programAccounts(rpc, POSITION_DISCRIMINATOR, fields);
  const decoder = getPositionDecoder();
  return decodeAll(raw, (b) => decoder.decode(b));
}

/** The key the program derives a market's address from, as a string for lookups. */
export function marketKeyId(level: bigint, deadline: bigint, direction: number): string {
  return `${level}:${deadline}:${direction}`;
}
