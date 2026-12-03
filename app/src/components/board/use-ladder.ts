'use client';

// The board's derived state: the chosen deadline, the levels on offer and their quotes.
// Levels change only when the price, the deadline or the minute does, so rows do not
// jump under a pointer; the quotes beside them are recomputed every second.

import { useMemo } from 'react';

import { type Board, chainNow } from '@/hooks/use-board';
import { type DeadlineChoice, type LadderRow, deadlineChoices, ladderLevels, ladderRows } from '@/lib/ladder';

export type Ladder = {
  now: bigint;
  choices: DeadlineChoice[];
  deadline: bigint;
  up: LadderRow[];
  down: LadderRow[];
};

export function useLadder(board: Board | undefined, nowSeconds: number, deadlineId: string): Ladder | null {
  const now = board ? chainNow(board, nowSeconds) : 0n;
  const minute = now / 60n;
  const spot = board?.trade.price.price ?? 0n;

  const plan = useMemo(() => {
    if (!board) return null;
    const t = minute * 60n;
    const choices = deadlineChoices(t);
    const deadline = (choices.find((c) => c.id === deadlineId) ?? choices[0]).deadline;
    const { asset } = board.trade;
    const levels = ladderLevels(spot, asset.exponent, asset.sigmaBps, deadline - t, asset.levelTick);
    return { choices, deadline, up: [...levels.up].reverse(), down: levels.down };
    // The board object changes on every refresh; only these inputs move the levels.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board === undefined, spot, minute, deadlineId, board?.trade.asset.sigmaBps]);

  if (!board || !plan) return null;
  const common = {
    spot,
    deadline: plan.deadline,
    chainNow: now,
    sigmaBps: board.trade.asset.sigmaBps,
    params: board.trade.pool.params,
    nav: board.nav,
    markets: board.byKey,
  };
  return {
    now,
    choices: plan.choices,
    deadline: plan.deadline,
    up: ladderRows({ ...common, levels: plan.up }),
    down: ladderRows({ ...common, levels: plan.down }),
  };
}
