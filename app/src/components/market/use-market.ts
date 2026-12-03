'use client';

// One market account, checked before it is trusted: it must exist, belong to the Airbag
// program and carry the Market discriminator. A page reached by URL can name any address.

import useSWR from 'swr';
import { type Address, fetchEncodedAccount, isAddress } from '@solana/kit';
import { useClient } from '@solana/react';

import { AIRBAG_PROGRAM_ADDRESS, MARKET_DISCRIMINATOR, type Market, decodeMarket } from '@airbag/client';

import type { AppClient } from '@/lib/kit';

export type MarketRead = { kind: 'found'; market: Market } | { kind: 'missing' } | { kind: 'not-a-market' };

const startsWith = (data: Uint8Array, prefix: Uint8Array | ArrayLike<number>) =>
  data.length >= prefix.length && Array.from(prefix).every((b, i) => data[i] === b);

export function useMarket(id: string) {
  const client = useClient<AppClient>();
  return useSWR<MarketRead>(
    isAddress(id) ? ['airbag:market', id] : null,
    async () => {
      const account = await fetchEncodedAccount(client.rpc, id as Address, { commitment: 'confirmed' });
      if (!account.exists) return { kind: 'missing' };
      if (account.programAddress !== AIRBAG_PROGRAM_ADDRESS || !startsWith(account.data, MARKET_DISCRIMINATOR)) {
        return { kind: 'not-a-market' };
      }
      try {
        return { kind: 'found', market: decodeMarket(account).data };
      } catch {
        return { kind: 'not-a-market' };
      }
    },
    { refreshInterval: 5_000, keepPreviousData: true },
  );
}
