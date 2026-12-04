// Rate limits on a shared RPC node. Every visitor's receipt and activity read leaves from
// one server, so a public node's per-IP limit is shared by all of them; a short burst is
// retried after a backoff instead of reaching the page as a failed read.

import { isSolanaError, type RpcTransport, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';

/**
 * True when the node refused for rate limiting. Kit's production build replaces error
 * messages with a code, so the HTTP status is read from the error's context; the text
 * match is for errors that did not come through Kit's transport.
 */
export function isRateLimited(error: unknown): boolean {
  if (isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)) return error.context.statusCode === 429;
  const text = String((error as { message?: string })?.message ?? error);
  return /\b429\b|too many requests|rate.?limit/i.test(text);
}

/** The node's Retry-After in milliseconds, when it sent one in seconds. */
function retryAfterMs(error: unknown): number | null {
  if (!isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)) return null;
  const header = error.context.headers?.get('retry-after');
  if (header == null || header.trim() === '') return null;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

export type RetryOptions = {
  /** Wait before each retry; its length is the number of retries. */
  delaysMs?: readonly number[];
  /** Upper bound on any one wait, including one the node asks for. */
  maxWaitMs?: number;
};

/**
 * Wraps a transport so a 429 is retried: after the node's Retry-After when it sends one,
 * else after the next backoff step, each wait capped. Any other failure, an aborted
 * request or a 429 after the last step goes to the caller unchanged.
 */
export function retryRateLimits(transport: RpcTransport, options: RetryOptions = {}): RpcTransport {
  const delays = options.delaysMs ?? [300, 1_000, 2_500];
  const maxWait = options.maxWaitMs ?? 4_000;
  return async function retrying<TResponse>(config: Parameters<RpcTransport>[0]) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await transport<TResponse>(config);
      } catch (error) {
        if (attempt >= delays.length || config.signal?.aborted || !isRateLimited(error)) throw error;
        const wait = Math.min(retryAfterMs(error) ?? delays[attempt], maxWait);
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  };
}
