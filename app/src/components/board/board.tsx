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
      <div className="board board--loading" aria-busy="true">
        <p className="t-body muted">{error ? 'Devnet is not answering. Retrying every few seconds.' : 'Reading the pool and the Pyth price from devnet.'}</p>
      </div>
    );
  }

  const p = board.trade.price;
  const age = Number(ladder.now - p.publishTime);
  const choose = (row: LadderRow, side: Side) => setPick({ level: row.level, direction: row.direction, deadline: ladder.deadline, side });
  const selected = (row: LadderRow, side: Side) =>
    pick !== null && pick.level === row.level && pick.deadline === ladder.deadline && pick.side === side;

  return (
    <div className="board">
      <div className="board__bar">
        <div className="spot">
          <span className="t-label muted">SOL on Pyth</span>
          <span className="spot__price mono">{price(p.price, p.exponent, 4)}</span>
          <span className="t-small muted">
            {'±'}
            {price(p.conf, p.exponent, 4)} · published {ago(age)}
          </span>
        </div>
        <div className="deadlines" role="group" aria-label="Deadline">
          {ladder.choices.map((c) => (
            <button
              type="button"
              key={c.id}
              className="chip"
              aria-pressed={c.id === deadlineId}
              onClick={() => setDeadlineId(c.id)}
            >
              <span>{c.label}</span>
              <span className="chip__sub">{when(c.deadline, nowSeconds)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="board__grid">
        <div className="ladder" role="table" aria-label={`Touch levels by ${when(ladder.deadline, nowSeconds)}`}>
          <div className="ladder__head" role="row">
            <span role="columnheader">Price</span>
            <span role="columnheader">Chance it is touched {until(ladder.deadline - ladder.now)}</span>
            <span role="columnheader" className="ladder__right">Yes pays $1</span>
            <span role="columnheader" className="ladder__right">No pays $1</span>
          </div>
          <div className="ladder__group t-label muted" role="row"><span role="cell">If SOL rises to</span></div>
          {ladder.up.map((row) => (
            <Row key={String(row.level)} row={row} spot={p.price} onPick={choose} selected={selected} />
          ))}
          <div className="ladder__spot" role="row">
            <span role="cell" className="mono">{price(p.price, p.exponent, 2)}</span>
            <span role="cell" className="t-label muted">SOL now</span>
          </div>
          <div className="ladder__group t-label muted" role="row"><span role="cell">If SOL falls to</span></div>
          {ladder.down.map((row) => (
            <Row key={String(row.level)} row={row} spot={p.price} onPick={choose} selected={selected} />
          ))}
        </div>

        <Ticket board={board} ladder={ladder} nowSeconds={nowSeconds} pick={pick} onPick={setPick} />
      </div>

      <Positions board={board} nowSeconds={nowSeconds} />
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
        <span className="t-small muted">{move(row.level, spot)}</span>
      </span>
      <span role="cell" className="ladder__chance">
        <span className="bar" aria-hidden="true">
          <span style={{ width: `${Math.min(100, chance)}%` }} />
        </span>
        <span className="t-small">
          {pct(row.probability)}
          {row.busy && <span className="tag" title="The pool already covers a lot here, so Yes costs 1.25x the chance">Busy</span>}
        </span>
      </span>
      <span role="cell" className="ladder__right">
        <button
          type="button"
          className="quote quote--yes"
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
          className="quote quote--no"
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
