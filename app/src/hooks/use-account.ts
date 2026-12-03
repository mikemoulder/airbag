'use client';

// The connected wallet's side of things: its test USDC balance and its open positions.

import useSWR from 'swr';
import { type Address } from '@solana/kit';
import { useClient } from '@solana/react';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';
import { TOKEN_PROGRAM_ADDRESS, fetchMaybeToken, findAssociatedTokenPda } from '@solana-program/token';

import { type Position, fetchPositions } from '@airbag/client';

import { type AppClient, addresses } from '@/lib/kit';

export type AccountState = {
  owner: Address;
  usdcAccount: Address;
  /** null when the wallet has no USDC account for the test mint yet. */
  usdc: bigint | null;
  lamports: bigint;
  positions: { address: string; data: Position }[];
};

export function accountKey(owner: string | undefined) {
  return owner ? ['airbag:account', owner] : null;
}

export function useAccountState() {
  const client = useClient<AppClient>();
  const connected = useConnectedWallet(client);
  const owner = connected?.account.address as Address | undefined;
  const swr = useSWR<AccountState>(
    accountKey(owner),
    async () => {
      const addrs = await addresses();
      const [usdcAccount] = await findAssociatedTokenPda({ owner: owner!, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
      const [token, balance, positions] = await Promise.all([
        fetchMaybeToken(client.rpc, usdcAccount),
        client.rpc.getBalance(owner!, { commitment: 'confirmed' }).send(),
        fetchPositions(client.rpc, { holder: owner! }),
      ]);
      return {
        owner: owner!,
        usdcAccount,
        usdc: token.exists ? token.data.amount : null,
        lamports: balance.value,
        positions,
      };
    },
    { refreshInterval: 15_000, dedupingInterval: 3_000, keepPreviousData: true },
  );
  return { ...swr, connected };
}
