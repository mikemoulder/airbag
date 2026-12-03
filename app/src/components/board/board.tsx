'use client';

import { useState } from 'react';

import { Direction, Side } from '@airbag/client';

import { useBoard, useNowSeconds, usePythStream } from '@/hooks/use-board';
import { ago, cents, move, pct, price, until, when } from '@/lib/format';
import type { LadderRow } from '@/lib/ladder';

import { Positions } from './positions';
import { Ticket, type Pick } from './ticket';
import { useLadder } from './use-ladder';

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
          <p className="muted">
            {error ? 'Devnet is not answering. Retrying every few seconds.' : 'Reading the pool and the Pyth price from devnet.'}
          </p>
        </div>
      </div>
    );
  }

  const p = board.trade.price;
  const age = Number(ladder.now - p.publishTime);
  const choose = (row: LadderRow, side: Side) => setPick({ level: row.level, direction: row.direction, deadline: ladder.deadline, side });
  const selected = (row: LadderRow, side: Side) =>
    pick !== null && pick.level === row.level && pick.deadline === ladder.deadline && pick.side === side;

  return (
    <div className="ui app board fill">
      <AppBar>
        <span className="spot" aria-live="off">
          <span className="ui-meta">SOL on Pyth</span>
          <b className="mono spot__price">{price(p.price, p.exponent, 4)}</b>
          <span className="ui-meta">
            {'±'}
            {price(p.conf, p.exponent, 4)} · {ago(age)}
          </span>
        </span>
      </AppBar>

      <div className="app__pane app__pane--list">
        <div className="app__tools">
          <span className="ui-meta">Deadline</span>
          <div className="seg seg--sm" role="group" aria-label="Deadline">
            {ladder.choices.map((c) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={c.id === deadlineId}
                aria-label={`${c.label}, until ${when(c.deadline, nowSeconds)}`}
                onClick={() => setDeadlineId(c.id)}
              >
                {c.id}
              </button>
            ))}
          </div>
        </div>
        <div className="ladder" role="table" aria-label={`Touch levels by ${when(ladder.deadline, nowSeconds)}`}>
          <div className="ladder__head" role="row">
            <span role="columnheader">SOL touches</span>
            <span role="columnheader">Chance by {when(ladder.deadline, nowSeconds)}</span>
            <span role="columnheader" className="ladder__right">
              Yes
            </span>
            <span role="columnheader" className="ladder__right">
              No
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
              SOL now · {until(ladder.deadline - ladder.now)} to the deadline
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

/** The window's own bar: three dots, where you are, and the live price on the right. */
function AppBar({ children }: { children?: React.ReactNode }) {
  return (
    <div className="app__bar">
      <span className="ui-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ui-title">Airbag</span>
      <span className="ui-meta">SOL touch markets</span>
      <span className="ui-spacer" />
      {children}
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
  const chance = Math.max(0.6, Number(row.probability) / 1e10);
  const dir = row.direction === Direction.Up ? 'rises to' : 'falls to';
  return (
    <div className="ladder__row" role="row">
      <span role="cell" className="ladder__level">
        <span className="mono">{price(row.level)}</span>
        <span className="ui-meta">{move(row.level, spot)}</span>
      </span>
      <span role="cell" className="ladder__chance">
        <span className="bar" aria-hidden="true">
          <span style={{ width: `${Math.min(100, chance)}%` }} />
        </span>
        <span className="mono">{pct(row.probability)}</span>
        {row.busy && (
          <span className="ui-chip ui-chip--plain" title="The pool already covers a lot here, so Yes costs 1.25 times the chance">
            Busy
          </span>
        )}
      </span>
      <span role="cell" className="ladder__right">
        <button
          type="button"
          className="px px--yes"
          aria-pressed={selected(row, Side.Yes)}
          disabled={!row.yesOffered}
          aria-label={row.yesOffered ? `Buy Yes: SOL ${dir} ${price(row.level)}, ${cents(row.yesPrice)}` : `Yes not offered at ${price(row.level)}`}
          onClick={() => onPick(row, Side.Yes)}
        >
          {row.yesOffered ? cents(row.yesPrice) : 'n/a'}
        </button>
      </span>
      <span role="cell" className="ladder__right">
        <button
          type="button"
          className="px px--no"
          aria-pressed={selected(row, Side.No)}
          aria-label={`Buy No: SOL never ${dir} ${price(row.level)}, ${cents(row.noPrice)}`}
          onClick={() => onPick(row, Side.No)}
        >
          {cents(row.noPrice)}
        </button>
      </span>
    </div>
  );
}
