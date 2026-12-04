import 'server-only';

// The RPC the server reads through. SOLANA_RPC_URL may carry a provider key: it stays on
// the server and never reaches the browser bundle.

import { createDefaultRpcTransport, createSolanaRpcFromTransport } from '@solana/kit';

import { retryRateLimits } from './rpc-retry';

export { isRateLimited } from './rpc-retry';

export const SERVER_RPC_URL =
  process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com';

const transport = createDefaultRpcTransport({ url: SERVER_RPC_URL });

/** For a read a visitor is waiting on, such as a receipt: a 429 is retried for a few seconds. */
export const serverRpc = createSolanaRpcFromTransport(retryRateLimits(transport));

/** For the activity feed, which stops at a 429, keeps what it has and refreshes later. */
export const feedRpc = createSolanaRpcFromTransport(transport);
