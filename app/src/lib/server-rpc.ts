import 'server-only';

// The RPC the server reads through. SOLANA_RPC_URL may carry a provider key: it stays on
// the server and never reaches the browser bundle.

import { createSolanaRpc } from '@solana/kit';

export const SERVER_RPC_URL =
  process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com';

export const serverRpc = createSolanaRpc(SERVER_RPC_URL);

/** True when the node refused for rate limiting, so the caller should stop and retry later. */
export function isRateLimited(error: unknown): boolean {
  const text = String((error as { message?: string })?.message ?? error);
  return /429|Too Many Requests|rate/i.test(text);
}
