import { airbagAddresses, fetchPool } from '@airbag/client';

import { allActivity } from '@/lib/activity-server';
import { serverRpc } from '@/lib/server-rpc';
import { usageOf } from '@/lib/usage';
import { toWire } from '@/lib/wire';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET /api/activity/usage: the program's usage since launch, counted from its own events.
 * `complete` is proven, not assumed: the events read run from #1 to the pool's own on-chain
 * counter with none missing. Until then (a cold server still reading history) the counts are
 * partial and say so.
 */
export async function GET() {
  try {
    const { pool } = await airbagAddresses();
    const [items, account] = await Promise.all([allActivity(), fetchPool(serverRpc, pool)]);
    const usage = usageOf(items);
    const onChain = account.data.eventSeq;
    const complete = usage.firstSeq === 1n && usage.missing === 0 && usage.lastSeq !== null && usage.lastSeq >= onChain;
    return new Response(toWire({ usage, eventsOnChain: onChain, complete }), {
      headers: { 'content-type': 'application/json', 'cache-control': complete ? 'public, max-age=15' : 'no-store' },
    });
  } catch (error) {
    return new Response(toWire({ error: String((error as Error)?.message ?? error) }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }
}
