import { isAddress } from '@solana/kit';

import { recentActivity } from '@/lib/activity-server';
import { toWire } from '@/lib/wire';

export const dynamic = 'force-dynamic';

/** GET /api/activity for the whole program, or ?market=<address> for one market's history. */
export async function GET(request: Request) {
  const market = new URL(request.url).searchParams.get('market');
  if (market !== null && !isAddress(market)) {
    return new Response(toWire({ error: 'That is not a market address.' }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  try {
    const items = market ? await recentActivity(market, 100) : await recentActivity(undefined, 60);
    return new Response(toWire({ items }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=5' },
    });
  } catch (error) {
    return new Response(toWire({ error: String((error as Error)?.message ?? error) }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }
}
