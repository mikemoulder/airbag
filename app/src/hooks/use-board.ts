'use client';

// The Markets board's chain state: pool, vault, asset, the Pyth price and the validator
// clock from one getMultipleAccounts call (one slot), the pool's markets from one
// getProgramAccounts call, and every new Pyth update pushed over a websocket as soon as
// the oracle posts it. Components share it through SWR's cache.

import { useEffect, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { getBase64Encoder } from '@solana/kit';
import { useClient } from '@solana/react';

import {
  type AirbagAddresses,
  type Market,
  PYTH_SOL_USD_DEVNET,
  type TradeState,
  fetchMarkets,
  marketKeyId,
  netAssetValue,
  readPriceUpdate,
  readTradeState,
} from '@airbag/client';

import { type AppClient, addresses } from '@/lib/kit';

export type MarketEntry = { address: string; data: Market };

export type Board = {
  addrs: AirbagAddresses;
  trade: TradeState;
  nav: bigint;
  markets: MarketEntry[];
  byKey: Map<string, MarketEntry>;
  /** This machine's clock when the chain clock was read. */
  readAtMs: number;
};

export const BOARD_KEY = 'airbag:board';

export function useBoard() {
  const client = useClient<AppClient>();
  return useSWR<Board>(
    BOARD_KEY,
    async () => {
      const addrs = await addresses();
      const [trade, markets] = await Promise.all([
        readTradeState(client.rpc, addrs, null),
        fetchMarkets(client.rpc, addrs.pool),
      ]);
      const byKey = new Map<string, MarketEntry>();
      for (const m of markets) byKey.set(marketKeyId(m.data.level, m.data.deadline, m.data.direction), m);
      return { addrs, trade, nav: netAssetValue(trade.pool, trade.vaultBalance), markets, byKey, readAtMs: Date.now() };
    },
    { refreshInterval: 15_000, dedupingInterval: 3_000, keepPreviousData: true },
  );
}

/** Pushes every new Pyth update into the board as the oracle posts it. Mount once. */
export function usePythStream(): void {
  const client = useClient<AppClient>();
  useEffect(() => {
    const abort = new AbortController();
    const base64 = getBase64Encoder();
    void (async () => {
      let backoff = 1_000;
      while (!abort.signal.aborted) {
        try {
          const stream = await client.rpcSubscriptions
            .accountNotifications(PYTH_SOL_USD_DEVNET, { encoding: 'base64', commitment: 'confirmed' })
            .subscribe({ abortSignal: abort.signal });
          backoff = 1_000;
          for await (const n of stream) {
            const price = readPriceUpdate(n.value.owner, base64.encode(n.value.data[0]));
            if (!price) continue;
            void mutate<Board>(
              BOARD_KEY,
              (board) =>
                board && price.publishTime > board.trade.price.publishTime
                  ? { ...board, trade: { ...board.trade, price } }
                  : board,
              { revalidate: false },
            );
          }
        } catch {
          if (abort.signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    })();
    return () => abort.abort();
  }, [client]);
}

/** Wall-clock seconds, ticking. */
export function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** The validator clock now, extrapolated from the last read. */
export function chainNow(board: Board, nowSeconds: number): bigint {
  return board.trade.chainTime + BigInt(Math.max(0, nowSeconds - Math.floor(board.readAtMs / 1000)));
}
