'use client';

// The markets board. Left: SOL's chart with the picked price drawn on it, the deadline, and
// one row per price (its chance, then Yes and No). Right: the order ticket and your positions.

import { useState } from 'react';

import { Direction, Side } from '@airbag/client';

import { useBoard, useNowSeconds, usePythStream } from '@/hooks/use-board';
import { cents, move, pct, price, until, when } from '@/lib/format';
import type { LadderRow } from '@/lib/ladder';
import { type ChartRange, PriceChart } from '@/components/price-chart';
import { Brand } from '@/components/brand';

import { Positions } from './positions';
import { Ticket, type Pick } from './ticket';
import { useLadder } from './use-ladder';

/** Each deadline gets the chart range that shows it best. */
const RANGE_FOR: Record<string, ChartRange> = { '15m': '5h', '1h': '5h', '4h': '1d', '1d': '1d', '3d': '12d', '7d': '12d' };

export function Board() {
  usePythStream();
  const { data: board, error } = useBoard();
  const nowSeconds = useNowSeconds();
  const [deadlineId, setDeadlineId] = useState('1h');
  const ladder = useLadder(board, nowSeconds, deadlineId);
  const [pick, setPick] = useState<Pick | null>(null);

  if (!board || !ladder) {
    return (
      <div className="ui app board fill" aria-busy="true">
        <AppBar />
        <div className="app__wait">
          <p className="muted">{error ? 'Devnet is not answering. Trying again.' : 'Loading prices from devnet.'}</p>
        </div>
      </div>
    );
  }

  const p = board.trade.price;
  const spot = Number(p.price) * 10 ** p.exponent;
  const age = Number(ladder.now - p.publishTime);
  const choose = (row: LadderRow, side: Side) => setPick({ level: row.level, direction: row.direction, deadline: ladder.deadline, side });
  const selected = (row: LadderRow, side: Side) =>
    pick !== null && pick.level === row.level && pick.deadline === ladder.deadline && pick.side === side;
  const fallback = ladder.up[ladder.up.length - 1] ?? ladder.down[0];
  const level = Number(pick?.level ?? fallback?.level ?? 0n) / 1e8;

  return (
    <div className="ui app board fill">
      <AppBar>
        <span className="spot" aria-live="off">
          <b className="mono spot__price">{price(p.price, p.exponent, 2)}</b>
          <span className={`spot__age ${age < 30 ? 'spot__age--live' : ''}`}>{age < 30 ? 'Live' : `${age} s old`}</span>
        </span>
      </AppBar>

      <div className="app__pane app__pane--list">
        <PriceChart
          range={RANGE_FOR[deadlineId] ?? '1d'}
          live={{ price: spot, time: Number(p.publishTime) }}
          lines={level > 0 ? [{ price: level, label: `${level > spot ? 'Up to' : 'Down to'} $${level.toFixed(2)}`, tone: 'yes' }] : []}
          height={200}
          label={`SOL price chart with the picked level, $${level.toFixed(2)}`}
        />
        <div className="app__tools">
          <span className="ui-meta">Ends in</span>
          <div className="seg seg--sm seg--6" role="group" aria-label="Deadline">
            {ladder.choices.map((c) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={c.id === deadlineId}
                aria-label={`${c.label}, at ${when(c.deadline, nowSeconds)}`}
                data-id={c.id}
                onClick={() => setDeadlineId(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <div className="ladder" role="table" aria-label={`Prices SOL could reach by ${when(ladder.deadline, nowSeconds)}`}>
          <div className="ladder__head" role="row">
            <span role="columnheader">SOL reaches</span>
            <span role="columnheader" className="ladder__right">
              Chance
            </span>
            <span role="columnheader" className="ladder__right ladder__buyhead">
              Buy
            </span>
          </div>
          {ladder.up.map((row) => (
            <Row key={String(row.level)} row={row} spot={p.price} onPick={choose} selected={selected} />
          ))}
          <div className="ladder__spot" role="row">
            <span role="cell">
              <span className="ladder__now mono">{price(p.price, p.exponent, 2)}</span>
            </span>
            <span role="cell" className="ui-meta">
              SOL now · market closes {until(ladder.deadline - ladder.now)}
            </span>
          </div>
          {ladder.down.map((row) => (
            <Row key={String(row.level)} row={row} spot={p.price} onPick={choose} selected={selected} />
          ))}
        </div>
      </div>

      <div className="app__pane app__pane--open">
        <Ticket board={board} ladder={ladder} nowSeconds={nowSeconds} pick={pick} onPick={setPick} />
        <Positions board={board} nowSeconds={nowSeconds} />
      </div>
    </div>
  );
}

/** The window's bar: SOL, its live price, and where settlement comes from. */
function AppBar({ children }: { children?: React.ReactNode }) {
  return (
    <div className="app__bar">
      <Brand name="sol" size={20} />
      <span className="ui-title">SOL / USD</span>
      {children}
      <span className="ui-spacer" />
      <span className="ui-meta app__settles">
        Settled by <Brand name="pyth" size={16} /> Pyth
      </span>
    </div>
  );
}

function Row({
  row,
  spot,
  onPick,
  selected,
}: {
  row: LadderRow;
  spot: bigint;
  onPick: (row: LadderRow, side: Side) => void;
  selected: (row: LadderRow, side: Side) => boolean;
}) {
  const up = row.direction === Direction.Up;
  const dir = up ? 'rises to' : 'falls to';
  return (
    <div className="ladder__row" role="row">
      <span role="cell" className="ladder__level">
        <span className={`ladder__arrow ${up ? 'is-up' : 'is-down'}`} aria-hidden="true">
          {up ? '↑' : '↓'}
        </span>
        <span className="mono">{price(row.level)}</span>
        <span className="ui-meta">{move(row.level, spot)}</span>
      </span>
      <span role="cell" className="ladder__chance ladder__right">
        <b className="mono">{pct(row.probability)}</b>
        {row.busy && (
          <span className="ui-chip ui-chip--plain" title="Lots of Yes already sold here, so Yes costs a bit more">
            Busy
          </span>
        )}
      </span>
      <span role="cell" className="ladder__right ladder__buy">
        <button
          type="button"
          className="px px--yes"
          aria-pressed={selected(row, Side.Yes)}
          disabled={!row.yesOffered}
          aria-label={row.yesOffered ? `Buy Yes: SOL ${dir} ${price(row.level)}, ${cents(row.yesPrice)}` : `Yes not offered at ${price(row.level)}`}
          onClick={() => onPick(row, Side.Yes)}
        >
          <span className="px__side">Yes</span> {row.yesOffered ? cents(row.yesPrice) : 'n/a'}
        </button>
        <button
          type="button"
          className="px px--no"
          aria-pressed={selected(row, Side.No)}
          aria-label={`Buy No: SOL never ${dir} ${price(row.level)}, ${cents(row.noPrice)}`}
          onClick={() => onPick(row, Side.No)}
        >
          <span className="px__side">No</span> {cents(row.noPrice)}
        </button>
      </span>
    </div>
  );
}
