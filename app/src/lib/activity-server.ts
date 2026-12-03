import 'server-only';

// The program's recent history, decoded on the server once per transaction and shared by
// every visitor: one getSignaturesForAddress per refresh, and getTransaction only for
// signatures it has not seen. A confirmed transaction never changes, so its decoded
// events are kept for the life of the process.

import { type Signature } from '@solana/kit';

import { AIRBAG_PROGRAM_ADDRESS, type DecodedEvent, airbagAddresses, eventsFromTransaction } from '@airbag/client';

import { isRateLimited, serverRpc } from './server-rpc';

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
let latest: { at: number; items: ActivityItem[] } | null = null;
let inflight: Promise<ActivityItem[]> | null = null;

/** One transaction's events, verified to come from the program's own event authority. */
export async function transactionEvents(signature: string) {
  const { eventAuthority } = await airbagAddresses();
  const tx = await serverRpc
    .getTransaction(signature as Signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' })
    .send();
  if (!tx) return null;
  return { tx, events: eventsFromTransaction(tx, eventAuthority) };
}

async function read(limit: number): Promise<ActivityItem[]> {
  const sigs = await serverRpc.getSignaturesForAddress(AIRBAG_PROGRAM_ADDRESS, { limit, commitment: 'confirmed' }).send();
  const ok = sigs.filter((s) => !s.err);
  let fetched = 0;
  for (const s of ok) {
    if (decoded.has(s.signature)) continue;
    if (fetched >= MAX_NEW_PER_READ) break;
    fetched++;
    try {
      const got = await transactionEvents(s.signature);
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

export async function recentActivity(limit = 60): Promise<ActivityItem[]> {
  if (latest && Date.now() - latest.at < FRESH_MS) return latest.items;
  inflight ??= read(limit)
    .then((items) => {
      latest = { at: Date.now(), items };
      return items;
    })
    .finally(() => {
      inflight = null;
    });
  try {
    return await inflight;
  } catch (error) {
    if (latest) return latest.items; // serve the last good read while the node recovers
    throw error;
  }
}
