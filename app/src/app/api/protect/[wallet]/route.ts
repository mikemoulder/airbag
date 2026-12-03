import { isAddress } from '@solana/kit';

import recorded from '@/lib/fixtures/protect.json';
import { protectView } from '@/lib/phoenix';
import type { ProtectView } from '@/lib/protect-types';

export const dynamic = 'force-dynamic';

// The only seam to Phoenix. A live answer is kept 15 s per wallet; when Phoenix or
// Hawkeye cannot be reached, a saved live answer for the same wallet is served instead,
// marked 'recorded' so the page says so. ?live=1 never falls back (used to record).

const FRESH_MS = 15_000;
const cache = new Map<string, { at: number; view: ProtectView }>();
const fixtures = recorded as Record<string, ProtectView>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!isAddress(wallet)) return json({ error: 'That is not a Solana wallet address.' }, 400);
  const liveOnly = new URL(request.url).searchParams.get('live') === '1';

  const hit = cache.get(wallet);
  if (hit && Date.now() - hit.at < FRESH_MS) return json(hit.view);
  try {
    const view = await protectView(wallet);
    cache.set(wallet, { at: Date.now(), view });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    return json(view);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const saved = fixtures[wallet];
    if (saved && !liveOnly) {
      return json({ ...saved, source: 'recorded', note: `Phoenix could not be reached (${reason}).` } satisfies ProtectView);
    }
    return json({ error: `Phoenix could not be reached: ${reason}` }, 502);
  }
}
