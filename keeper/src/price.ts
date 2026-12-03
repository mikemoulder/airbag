// Watches a Pyth PriceUpdateV2 account through a websocket subscription, with a poll that
// wakes only when the subscription has been quiet longer than the feed's update period
// (the socket can drop silently). Both feed one callback, which keeps only updates newer
// than the last one it saw. Polling sparingly matters: public RPCs rate-limit by IP.

import {
  type Address,
  type GetAccountInfoApi,
  type Rpc,
  type RpcSubscriptions,
  type SolanaRpcSubscriptionsApi,
  getBase64Encoder,
} from '@solana/kit';

import { readPriceUpdate } from '@airbag/client';

import type { ObservedPrice } from './planner';

export type PriceSource = 'subscription' | 'poll';

export type PriceWatch = {
  rpc: Rpc<GetAccountInfoApi>;
  rpcSubscriptions: RpcSubscriptions<SolanaRpcSubscriptionsApi>;
  account: Address;
  pollMs: number;
  /** Poll only after the subscription has been silent this long. */
  quietMs: number;
  signal: AbortSignal;
  onPrice: (price: ObservedPrice, source: PriceSource) => void;
  onError: (error: unknown, source: PriceSource) => void;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function watchPrice(w: PriceWatch): void {
  const base64 = getBase64Encoder();
  let newest = -1n;
  let lastPushMs = 0;
  const handle = (owner: Address, data: string, source: PriceSource) => {
    if (source === 'subscription') lastPushMs = Date.now();
    const price = readPriceUpdate(owner, base64.encode(data));
    if (!price || price.publishTime <= newest) return;
    newest = price.publishTime;
    w.onPrice({ ...price, account: w.account, seenAtMs: Date.now() }, source);
  };

  const poll = async () => {
    if (Date.now() - lastPushMs < w.quietMs) return;
    try {
      const { value } = await w.rpc
        .getAccountInfo(w.account, { encoding: 'base64', commitment: 'confirmed' })
        .send();
      if (value) handle(value.owner, value.data[0], 'poll');
    } catch (error) {
      w.onError(error, 'poll');
    }
  };
  const timer = setInterval(poll, w.pollMs);
  w.signal.addEventListener('abort', () => clearInterval(timer));
  void poll();

  void (async () => {
    let backoff = 1_000;
    while (!w.signal.aborted) {
      try {
        const stream = await w.rpcSubscriptions
          .accountNotifications(w.account, { encoding: 'base64', commitment: 'confirmed' })
          .subscribe({ abortSignal: w.signal });
        backoff = 1_000;
        for await (const n of stream) handle(n.value.owner, n.value.data[0], 'subscription');
      } catch (error) {
        if (w.signal.aborted) return;
        w.onError(error, 'subscription');
      }
      await delay(backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  })();
}
