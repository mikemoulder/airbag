// SOL/USD price history for the charts: Coinbase's public candles, because Pyth's history
// API needs a key. The live part of every chart is Pyth's own price, streamed in the browser;
// settlement never reads this route.

export const revalidate = 0;

/** Range -> candle size in seconds. Coinbase returns at most 300 candles. */
const RANGES = { '5h': 60, '1d': 300, '12d': 3_600 } as const;
type Range = keyof typeof RANGES;

const cache = new Map<Range, { at: number; body: string }>();
const FRESH_MS = 30_000;

export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get('range') ?? '1d';
  const range: Range = asked in RANGES ? (asked as Range) : '1d';
  const hit = cache.get(range);
  if (hit && Date.now() - hit.at < FRESH_MS) return json(hit.body);

  const granularity = RANGES[range];
  try {
    const res = await fetch(`https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=${granularity}`, {
      signal: AbortSignal.timeout(8_000),
      headers: { 'user-agent': 'airbag-app' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Coinbase answered ${res.status}`);
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) throw new Error('unexpected candle format');
    // [time, low, high, open, close, volume], newest first. Checked field by field.
    const points = rows
      .filter((r): r is number[] => Array.isArray(r) && r.length >= 5 && r.every((v) => typeof v === 'number' && Number.isFinite(v)))
      .map((r) => ({ time: r[0], close: r[4] }))
      .filter((p) => p.close > 0)
      .sort((a, b) => a.time - b.time);
    const body = JSON.stringify({ range, source: 'Coinbase SOL-USD', points });
    cache.set(range, { at: Date.now(), body });
    return json(body);
  } catch (error) {
    if (hit) return json(hit.body);
    return json(JSON.stringify({ error: String((error as Error)?.message ?? error) }), 503);
  }
}

function json(body: string, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=15' } });
}
