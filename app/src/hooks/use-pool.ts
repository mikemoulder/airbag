'use client';

// What the board does not read: the LP share supply, and the connected wallet's shares.

import useSWR from 'swr';
import { type Address } from '@solana/kit';
import { useClient } from '@solana/react';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';
import { fetchMaybeToken, fetchMint } from '@solana-program/token';

import { shareAccountOf } from '@airbag/client';

import { type AppClient, addresses } from '@/lib/kit';

export type PoolShares = { supply: bigint; mine: bigint | null; shareAccount: Address | null };

export function usePoolShares() {
  const client = useClient<AppClient>();
  const connected = useConnectedWallet(client);
  const owner = connected?.account.address as Address | undefined;
  return useSWR<PoolShares>(
    ['airbag:pool-shares', owner ?? 'none'],
    async () => {
      const addrs = await addresses();
      const mint = await fetchMint(client.rpc, addrs.shareMint, { commitment: 'confirmed' });
      if (!owner) return { supply: mint.data.supply, mine: null, shareAccount: null };
      const shareAccount = await shareAccountOf(owner, addrs);
      const token = await fetchMaybeToken(client.rpc, shareAccount, { commitment: 'confirmed' });
      return { supply: mint.data.supply, mine: token.exists ? token.data.amount : 0n, shareAccount };
    },
    { refreshInterval: 20_000, keepPreviousData: true },
  );
}
