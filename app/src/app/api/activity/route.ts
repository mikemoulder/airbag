import { recentActivity } from '@/lib/activity-server';
import { toWire } from '@/lib/wire';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const items = await recentActivity(60);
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
