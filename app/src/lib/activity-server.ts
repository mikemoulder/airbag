import 'server-only';

// The program's recent history, decoded on the server once per transaction and shared by
// every visitor: one getSignaturesForAddress per refresh, and getTransaction only for
// signatures it has not seen. A confirmed transaction never changes, so its decoded
// events are kept for the life of the process.

import { type Address, type Signature } from '@solana/kit';

import { AIRBAG_PROGRAM_ADDRESS, type DecodedEvent, airbagAddresses, eventsFromTransaction } from '@airbag/client';

import { feedRpc, isRateLimited, serverRpc } from './server-rpc';

export type ActivityItem = {
  signature: string;
  slot: bigint;
  blockTime: number | null;
  event: DecodedEvent;
  /** Position of the event inside its transaction. */
  index: number;
};

const decoded = new Map<string, ActivityItem[]>();
const FRESH_MS = 6_000;
const MAX_NEW_PER_READ = 24;
/** One feed per address read: the program (everything), or a single market. */
type Feed = { at: number; items: ActivityItem[] } | null;
const feeds = new Map<string, Feed>();
const inflight = new Map<string, Promise<ActivityItem[]>>();

/**
 * One transaction's events, verified to come from the program's own event authority. A
 * receipt reads through the retrying client; the feed passes its own, which does not wait.
 */
export async function transactionEvents(signature: string, rpc: typeof serverRpc = serverRpc) {
  const { eventAuthority } = await airbagAddresses();
  const tx = await rpc
    .getTransaction(signature as Signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' })
    .send();
  if (!tx) return null;
  return { tx, events: eventsFromTransaction(tx, eventAuthority) };
}

async function read(account: Address, limit: number): Promise<ActivityItem[]> {
  const sigs = await feedRpc.getSignaturesForAddress(account, { limit, commitment: 'confirmed' }).send();
  const ok = sigs.filter((s) => !s.err);
  let fetched = 0;
  for (const s of ok) {
    if (decoded.has(s.signature)) continue;
    if (fetched >= MAX_NEW_PER_READ) break;
    fetched++;
    try {
      const got = await transactionEvents(s.signature, feedRpc);
      if (!got) continue; // not visible to this node yet; try again next read
      decoded.set(
        s.signature,
        got.events.map((event, index) => ({
          signature: s.signature,
          slot: got.tx.slot,
          blockTime: got.tx.blockTime === null ? null : Number(got.tx.blockTime),
          event,
          index,
        })),
      );
    } catch (error) {
      if (isRateLimited(error)) break; // keep what we have; the next read continues
      throw error;
    }
  }
  return ok.flatMap((s) => [...(decoded.get(s.signature) ?? [])].reverse());
}

/**
 * Recent events for `account`: the program by default, or one market, whose account every
 * transaction about it writes to (open, buys, the touch proof, payouts).
 */
export async function recentActivity(account: Address = AIRBAG_PROGRAM_ADDRESS, limit = 60): Promise<ActivityItem[]> {
  const latest = feeds.get(account) ?? null;
  if (latest && Date.now() - latest.at < FRESH_MS) return latest.items;
  let running = inflight.get(account);
  if (!running) {
    running = read(account, limit)
      .then((items) => {
        feeds.set(account, { at: Date.now(), items });
        if (feeds.size > 300) feeds.delete(feeds.keys().next().value as string);
        return items;
      })
      .finally(() => inflight.delete(account));
    inflight.set(account, running);
  }
  try {
    return await running;
  } catch (error) {
    if (latest) return latest.items; // serve the last good read while the node recovers
    throw error;
  }
}
