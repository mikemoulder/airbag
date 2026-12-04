'use client';

import Link from 'next/link';

import { useActivity } from '@/hooks/use-activity';
import { useBoard, useNowSeconds } from '@/hooks/use-board';
import { ago } from '@/lib/format';

import { type MarketInfo, describe } from './describe';

const KIND_LABEL: Record<string, string> = {
  buy: 'Buy',
  open: 'New market',
  touch: 'Touch',
  expire: 'Expired',
  paid: 'Payout',
  closed: 'Closed',
  pool: 'Pool',
  risk: 'Risk',
};

export function ActivityFeed({ limit = 40, only, market }: { limit?: number; only?: string[]; market?: string }) {
  const { data: items, error, isLoading } = useActivity(market);
  const { data: board } = useBoard();
  const now = useNowSeconds();

  const markets = new Map<string, MarketInfo>();
  for (const m of board?.markets ?? []) markets.set(m.address, m.data);
  for (const it of items ?? []) {
    if (it.event.name === 'MarketCreated') {
      const d = it.event.data;
      if (!markets.has(d.market)) markets.set(d.market, { level: d.level, direction: d.direction, deadline: d.deadline });
    }
  }
  const keeper = board?.trade.pool.riskAuthority;

  if (!items) {
    const note = error ? 'Devnet is not answering; retrying.' : isLoading ? 'Reading the program’s recent transactions.' : '';
    return <p className="t-body muted">{note}</p>;
  }
  const rows = items
    .map((it) => ({ it, d: describe(it.event, markets, keeper, it.blockTime) }))
    .filter((r) => !only || only.includes(r.d.kind))
    .slice(0, limit);
  if (rows.length === 0) return <p className="t-body muted feed__none">Nothing of this kind in the program&rsquo;s recent transactions.</p>;

  return (
    <ol className="feed">
      {rows.map(({ it, d }) => (
        <li key={`${it.signature}:${it.index}`} className={`feed__row feed__row--${d.kind}`}>
          <span className="feed__kind t-label">{KIND_LABEL[d.kind] ?? d.kind}</span>
          <div className="feed__text">
            <p className="feed__title">{d.title}</p>
            {d.detail && <p className="t-small muted">{d.detail}</p>}
          </div>
          <div className="feed__meta t-small">
            <Link className="link" href={`/tx/${it.signature}`}>
              Receipt
            </Link>
            <span className="muted">{it.blockTime ? ago(now - it.blockTime) : ''}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
