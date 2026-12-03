'use client';

// Sends instructions with the connected wallet and reports what happened in plain words.
// v1 when the wallet can sign it; otherwise the same instructions as a v0 message.

import { useCallback, useState } from 'react';
import { mutate } from 'swr';
import type { Instruction } from '@solana/kit';
import { useClient } from '@solana/react';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';

import { explainError } from '@airbag/client';

import { type AppClient, clientV0 } from '@/lib/kit';

import { BOARD_KEY } from './use-board';

export type SendState =
  | { status: 'idle' }
  | { status: 'pending'; label: string }
  | { status: 'done'; label: string; signature: string }
  | { status: 'failed'; label: string; message: string };

/** The reason a send failed, in words a trader can act on. */
export function sendFailure(error: unknown): string {
  const e = explainError(error);
  const text = `${e.name ?? ''} ${e.message} ${(e.logs ?? []).join(' ')}`;
  if (/reject|denied|declined|cancel/i.test(text)) return 'You declined it in your wallet. Nothing was sent.';
  if (/insufficient (lamports|funds)|no record of a prior credit/i.test(text))
    return 'This wallet needs a little devnet SOL for fees. Get some at faucet.solana.com.';
  if (/blockhash|expired/i.test(text)) return 'The transaction expired before it landed. Nothing was charged; try again.';
  if (e.name) return `${e.message} (${e.name})`;
  return e.message;
}

/** After a transaction lands: the board, the wallet, any open market page and its history. */
export function refreshChainData(): void {
  void mutate(BOARD_KEY);
  void mutate((key) => Array.isArray(key) && ['airbag:account', 'airbag:market', 'airbag:activity'].includes(key[0]));
}

export function useSend() {
  const client = useClient<AppClient>();
  const connected = useConnectedWallet(client);
  const [state, setState] = useState<SendState>({ status: 'idle' });

  const send = useCallback(
    async (label: string, instructions: Instruction[]): Promise<string | null> => {
      if (!connected?.signer) {
        setState({ status: 'failed', label, message: 'Connect a wallet that can sign transactions first.' });
        return null;
      }
      setState({ status: 'pending', label });
      try {
        const sender = connected.supportedTransactionVersions.has(1) ? client : clientV0;
        const result = await sender.sendTransaction(instructions);
        const signature = result.context.signature as string;
        setState({ status: 'done', label, signature });
        refreshChainData();
        return signature;
      } catch (error) {
        setState({ status: 'failed', label, message: sendFailure(error) });
        return null;
      }
    },
    [client, connected],
  );

  const reset = useCallback(() => setState({ status: 'idle' }), []);
  return { state, send, reset, connected };
}
