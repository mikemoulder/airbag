'use client';

// Activity as one window, the board's app frame: the record on the left (what the program did in
// its recent transactions, by kind, with totals and the keeper's measured proof latency), the
// decoded feed on the right, filtered to the kind picked. Every number is computed from the
// program's own events, as read from devnet.

import { useState } from 'react';

import type { DecodedEvent } from '@airbag/client';

import { type ActivityItem, useActivity } from '@/hooks/use-activity';
import { type UsageReport, useUsage } from '@/hooks/use-usage';
import { usd } from '@/lib/format';

import { ActivityFeed } from './feed';

type GroupId = 'all' | 'buy' | 'open' | 'touch' | 'settle' | 'pool';

const GROUPS: { id: GroupId; label: string; kinds?: string[] }[] = [
  { id: 'all', label: 'All events' },
  { id: 'buy', label: 'Buys', kinds: ['buy'] },
  { id: 'open', label: 'Markets opened', kinds: ['open'] },
  { id: 'touch', label: 'Touches proven', kinds: ['touch'] },
  { id: 'settle', label: 'Payouts and No wins', kinds: ['paid', 'closed', 'expire'] },
  { id: 'pool', label: 'Pool and volatility', kinds: ['pool', 'risk'] },
];

const GROUP_OF: Record<DecodedEvent['name'], GroupId> = {
  Bought: 'buy',
  MarketCreated: 'open',
  TouchProven: 'touch',
  TouchCorrected: 'touch',
  ResolvedNo: 'settle',
  Claimed: 'settle',
  LiquidityAdded: 'pool',
  LiquidityRemoved: 'pool',
  PoolInitialized: 'pool',
  VolatilitySet: 'pool',
  PoolStateChanged: 'pool',
};

/** Counts and totals per kind, and how long each proven touch took to land after Pyth published it. */
export function recordOf(items: ActivityItem[]) {
  const count: Record<GroupId, number> = { all: items.length, buy: 0, open: 0, touch: 0, settle: 0, pool: 0 };
  let premiums = 0n;
  let paid = 0n;
  const lags: number[] = [];
  let sigmaBps: number | null = null;
  for (const it of items) {
    const e = it.event;
    count[GROUP_OF[e.name]] += 1;
    if (e.name === 'Bought') premiums += e.data.cost;
    if (e.name === 'Claimed') paid += e.data.paid;
    if (e.name === 'TouchProven' && it.blockTime !== null) lags.push(Math.max(0, it.blockTime - Number(e.data.publishTime)));
    // Items are newest first, so the first volatility seen is the one in force.
    if (e.name === 'VolatilitySet' && sigmaBps === null) sigmaBps = e.data.sigmaBps;
  }
  lags.sort((a, b) => a - b);
  const median =
    lags.length === 0
      ? null
      : lags.length % 2
        ? lags[(lags.length - 1) / 2]
        : (lags[lags.length / 2 - 1] + lags[lags.length / 2]) / 2;
  return { count, premiums, paid, lags, median, sigmaBps, transactions: new Set(items.map((it) => it.signature)).size };
}

export function ActivityApp() {
  const { data: items, error } = useActivity();
  const [group, setGroup] = useState<GroupId>('all');
  const record = items ? recordOf(items) : null;
  const picked = GROUPS.find((g) => g.id === group) ?? GROUPS[0];

  const figure = (id: GroupId): string => {
    if (!record) return '';
    switch (id) {
      case 'buy':
        return `${usd(record.premiums)} paid in`;
      case 'touch':
        return record.median !== null ? `${record.median} s median lag` : 'none recent';
      case 'settle':
        return `${usd(record.paid)} paid out`;
      case 'pool':
        return record.sigmaBps !== null ? `volatility ${(record.sigmaBps / 100).toFixed(1)}%` : '';
      case 'all':
        return `${record.transactions} transactions`;
      default:
        return '';
    }
  };

  return (
    <div className="ui app activity-app fill">
      <div className="app__bar">
        <span className="ui-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="ui-title">Airbag</span>
        <span className="ui-meta">Activity</span>
        <span className="ui-spacer" />
        <span className="ui-meta">Decoded from the program&rsquo;s events on devnet</span>
      </div>

      <UsageStrip />

      <div className="app__pane app__pane--list">
        <div className="protect-app__body">
          {!record ? (
            <p className="protect-app__state">
              {error ? 'Devnet is not answering; retrying.' : 'Reading the program’s recent transactions.'}
            </p>
          ) : (
            <>
              <div className="pos-list" role="group" aria-label="Show one kind of event">
                <div className="pos-list__head" aria-hidden="true">
                  <span>Kind</span>
                  <span className="pos-row__num">Events</span>
                  <span className="pos-row__num">Measured</span>
                </div>
                {GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="pos-row"
                    aria-pressed={group === g.id}
                    onClick={() => setGroup(g.id)}
                  >
                    <span className="pos-row__what">
                      <b>{g.label}</b>
                    </span>
                    <span className="pos-row__num mono">{record.count[g.id]}</span>
                    <span className="pos-row__num">{figure(g.id)}</span>
                  </button>
                ))}
              </div>
              <p className="ticket__note">
                Counted over the {record.transactions} most recent transactions that carry Airbag events. The lag is the time from
                Pyth publishing a price to the proof that used it landing in a block
                {record.lags.length > 0
                  ? `: ${record.lags.length} proven, the slowest in ${record.lags[record.lags.length - 1]} s`
                  : ''}
                .
              </p>
            </>
          )}
        </div>
      </div>

      <div className="app__pane app__pane--open">
        <section className="ticket" aria-labelledby="feed-h">
          <div className="ticket__head">
            <p id="feed-h" className="ticket__title">
              {picked.label}
            </p>
            <span className="ui-meta">Newest first. Each receipt decodes one transaction.</span>
          </div>
          <ActivityFeed limit={120} only={picked.kinds} />
        </section>
      </div>
    </div>
  );
}

const since = (seconds: number | null) =>
  seconds === null ? '' : new Date(seconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Usage since launch, across the window: every number from the program's own events. */
function UsageStrip() {
  const { data, error } = useUsage();
  const u = data?.usage;
  const n = (x: number | undefined) => (x === undefined ? '…' : x.toLocaleString('en-US'));
  return (
    <div className="app__strip pool-strip" role="group" aria-label="Usage since launch, counted from the program's events">
      <dl className="pool-strip__nums usage-strip__nums">
        <div>
          <dt>Wallets that bought</dt>
          <dd className="mono">{n(u?.traders)}</dd>
        </div>
        <div>
          <dt>Buys</dt>
          <dd className="mono">{n(u?.buys)}</dd>
        </div>
        <div>
          <dt>Traded</dt>
          <dd className="mono">{u ? usd(u.traded) : '…'}</dd>
        </div>
        <div>
          <dt>Markets opened</dt>
          <dd className="mono">{n(u?.marketsOpened)}</dd>
        </div>
        <div>
          <dt>Touches proven</dt>
          <dd className="mono">{n(u?.touchesProven)}</dd>
        </div>
        <div>
          <dt>Paid to winners</dt>
          <dd className="mono">{u ? usd(u.paidOut) : '…'}</dd>
        </div>
      </dl>
      <p className="meter__text">{usageNote(data, error)}</p>
    </div>
  );
}

function usageNote(data: UsageReport | undefined, error: unknown): string {
  if (!data) return error ? 'Devnet is not answering; retrying.' : 'Reading the program’s history.';
  const { usage: u, eventsOnChain, complete } = data;
  if (!complete) return `Counting: ${u.events.toLocaleString('en-US')} of ${eventsOnChain.toLocaleString('en-US')} events read so far.`;
  return `All time, since ${since(u.firstTime)}: events #1 to #${eventsOnChain.toString()}, none missing, checked against the pool’s on-chain counter. Includes the team’s test wallets.`;
}
