import 'server-only';

// The program's recent history, decoded on the server once per transaction and shared by
// every visitor: one getSignaturesForAddress per refresh, and getTransaction only for
// signatures it has not seen. A confirmed transaction never changes, so its decoded
// events are kept for the life of the process.

import { type Address, type Signature } from '@solana/kit';

import { AIRBAG_PROGRAM_ADDRESS, type DecodedEvent, airbagAddresses, eventsFromTransaction } from '@airbag/client';

import { SERVER_RPC_URL, feedRpc, isRateLimited, serverRpc } from './server-rpc';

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

// ---------------------------------------------------------------- all time
// Usage since launch needs every transaction, not the recent page. One getTransaction per
// signature does not survive a cold start: a free provider plan allows a burst of about ten,
// then answers 429 with a Retry-After of seconds (measured: ten reads in 30 ms each, then 4 to
// 12 s each). So the first read takes history in pages of 100 full transactions through
// Helius's getTransactionsForAddress (0.74 s a page, measured), and later reads fetch only
// signatures newer than the last one seen, one by one. On a node without that method every
// transaction is read one by one, three at a time, and a rate limit or the time budget ends a
// read with what it has; the next continues. Decoded transactions are shared with the feed.

const HISTORY_CAP = 20_000;
const ALL_FRESH_MS = 20_000;
/** One request decodes for at most this long, then answers with what it has; the next continues. */
const READ_BUDGET_MS = 8_000;
let history: { at: number; signatures: string[]; complete: boolean } | null = null;
let historyRun: Promise<ActivityItem[]> | null = null;

async function signaturesSince(until: string | undefined): Promise<string[]> {
  const out: string[] = [];
  let before: Signature | undefined;
  for (;;) {
    const page = await serverRpc
      .getSignaturesForAddress(AIRBAG_PROGRAM_ADDRESS, {
        limit: 1_000,
        commitment: 'confirmed',
        ...(before ? { before } : {}),
        ...(until ? { until: until as Signature } : {}),
      })
      .send();
    for (const s of page) if (!s.err) out.push(s.signature);
    if (page.length < 1_000 || out.length >= HISTORY_CAP) return out;
    before = page[page.length - 1].signature;
  }
}

async function decodeAll(signatures: string[], budgetMs: number): Promise<void> {
  const stopAt = Date.now() + budgetMs;
  const todo = signatures.filter((s) => !decoded.has(s));
  let next = 0;
  let limited = false;
  const worker = async () => {
    while (next < todo.length && !limited && Date.now() < stopAt) {
      const signature = todo[next++];
      let got: Awaited<ReturnType<typeof transactionEvents>>;
      try {
        got = await transactionEvents(signature, serverRpc);
      } catch (error) {
        if (!isRateLimited(error)) throw error;
        limited = true; // keep what decoded; the next read carries on from here
        return;
      }
      if (!got) continue; // not visible to this node yet; the next read tries again
      decoded.set(
        signature,
        got.events.map((event, index) => ({
          signature,
          slot: got.tx.slot,
          blockTime: got.tx.blockTime === null ? null : Number(got.tx.blockTime),
          event,
          index,
        })),
      );
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
}

type RawTransaction = Parameters<typeof eventsFromTransaction>[0] & {
  transaction: { signatures: string[] };
  slot: number;
  blockTime: number | null;
};
let batchUnsupported = false;

/**
 * Decodes history a page of 100 full transactions at a time until every signature in `want`
 * is decoded. False when the node does not offer the method, so the caller reads one by one.
 */
async function decodeInPages(want: string[]): Promise<boolean> {
  if (batchUnsupported) return false;
  const { eventAuthority } = await airbagAddresses();
  const missing = new Set(want.filter((s) => !decoded.has(s)));
  let paginationToken: string | undefined;
  for (let page = 0; missing.size > 0 && page < HISTORY_CAP / 100; page++) {
    const res = await fetch(SERVER_RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransactionsForAddress',
        params: [
          AIRBAG_PROGRAM_ADDRESS,
          { transactionDetails: 'full', limit: 100, encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed', ...(paginationToken ? { paginationToken } : {}) },
        ],
      }),
    });
    if (!res.ok) return page > 0; // a refusal mid-way keeps what decoded; the rest goes one by one
    const body = (await res.json()) as { result?: { data: RawTransaction[]; paginationToken?: string | null }; error?: { code: number } };
    if (body.error || !body.result) {
      if (body.error?.code === -32601) batchUnsupported = true;
      return page > 0;
    }
    for (const tx of body.result.data) {
      const signature = tx.transaction.signatures[0];
      decoded.set(
        signature,
        eventsFromTransaction(tx, eventAuthority).map((event, index) => ({ signature, slot: BigInt(tx.slot), blockTime: tx.blockTime, event, index })),
      );
      missing.delete(signature);
    }
    paginationToken = body.result.paginationToken ?? undefined;
    if (!paginationToken || body.result.data.length === 0) break;
  }
  return true;
}

/** Every event the program has emitted, newest first. */
export async function allActivity(): Promise<ActivityItem[]> {
  if (history?.complete && Date.now() - history.at < ALL_FRESH_MS) return history.signatures.flatMap((s) => decoded.get(s) ?? []);
  historyRun ??= (async () => {
    const newer = await signaturesSince(history?.signatures[0]);
    const signatures = [...newer, ...(history?.signatures ?? [])];
    if (signatures.filter((s) => !decoded.has(s)).length > 10) await decodeInPages(signatures).catch(() => false);
    await decodeAll(signatures, READ_BUDGET_MS);
    // Every signature stays listed: one this node could not decode yet (a rate limit, or not
    // visible) is asked for again on the next read, and until then the history is not fresh.
    history = { at: Date.now(), signatures, complete: signatures.every((s) => decoded.has(s)) };
    return history.signatures.flatMap((s) => decoded.get(s) ?? []);
  })().finally(() => {
    historyRun = null;
  });
  return historyRun;
}
