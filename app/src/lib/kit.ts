// One Kit client for the whole app. The connected wallet pays and signs (Wallet Standard
// discovery, no wallet-specific adapters); reads go to the same RPC. Transactions are v1.
// A wallet that cannot sign v1 yet is routed through a second client that plans v0
// messages with the same wallet as payer: every Airbag transaction fits in 1,232 bytes.

import { type TransactionSigner, createClient, extendClient } from '@solana/kit';
import { solanaRpc } from '@solana/kit-plugin-rpc';
import { walletSigner } from '@solana/kit-plugin-wallet';

import { type AirbagAddresses, airbagAddresses } from '@airbag/client';

export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com';
export const CHAIN = 'solana:devnet' as const;

export const client = createClient()
  .use(walletSigner({ chain: CHAIN }))
  .use(solanaRpc({ rpcUrl: RPC_URL, transactionConfig: { version: 1 } }));

export type AppClient = Awaited<typeof client>;

export const clientV0 = createClient()
  .use(<T extends object>(c: T) =>
    extendClient(c, {
      get payer(): TransactionSigner {
        return client.payer;
      },
    }),
  )
  .use(solanaRpc({ rpcUrl: RPC_URL, transactionConfig: { version: 0 } }));

let addressesPromise: Promise<AirbagAddresses> | null = null;
/** Every fixed address of the deployment, derived once from the program id. */
export function addresses(): Promise<AirbagAddresses> {
  addressesPromise ??= airbagAddresses();
  return addressesPromise;
}

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}
