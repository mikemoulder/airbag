'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { Direction, Side, directionFor, marketKeyId, quoteBuy, roundToTick } from '@airbag/client';

import type { Board } from '@/hooks/use-board';
import { SLIPPAGE_BPS, problemText, useBuy, useTestUsdc } from '@/hooks/use-buy';
import { cents, parsePrice, parseUsd, pct, price, until, usd, when } from '@/lib/format';
import { explorerTx } from '@/lib/links';
import { CONNECT_EVENT } from '@/components/wallet-button';

import type { Ladder } from './use-ladder';

export type Pick = { level: bigint; direction: Direction; deadline: bigint; side: Side };

export function Ticket({
  board,
  ladder,
  nowSeconds,
  pick,
  onPick,
}: {
  board: Board;
  ladder: Ladder;
  nowSeconds: number;
  pick: Pick | null;
  onPick: (p: Pick) => void;
}) {
  const { buy: runBuy, sent, reset, connected, prepError, busy: buying } = useBuy();
  const faucet = useTestUsdc();
  const account = faucet.account;
  const [payoutText, setPayoutText] = useState('100');
  const [levelText, setLevelText] = useState('');

  const spot = board.trade.price.price;
  const fallback = ladder.up[ladder.up.length - 1] ?? ladder.down[0];
  const active: Pick | null =
    pick ?? (fallback ? { level: fallback.level, direction: fallback.direction, deadline: ladder.deadline, side: Side.Yes } : null);

  useEffect(() => {
    if (active) setLevelText((Number(active.level) / 1e8).toFixed(2));
    // Only when the chosen level changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.level]);

  if (!active) return null;

  const shares = parseUsd(payoutText);
  const key = { level: active.level, deadline: active.deadline, direction: active.direction };
  const entry = board.byKey.get(marketKeyId(key.level, key.deadline, key.direction));
  const tradeState = { ...board.trade, chainTime: ladder.now, market: entry?.data ?? null };
  const q = shares && shares > 0n ? quoteBuy(tradeState, key, active.side, shares, SLIPPAGE_BPS) : null;

  const yes = active.side === Side.Yes;
  const verb = active.direction === Direction.Up ? 'rises to' : 'falls to';
  const usdc = account.data?.usdc ?? null;
  const shortOfUsdc = connected && q && !q.problem && (usdc ?? 0n) < q.maxCost;
  const lowSol = connected && account.data && account.data.lamports < 10_000_000n;

  const setSide = (side: Side) => {
    reset();
    onPick({ ...active, side });
  };

  const applyLevel = () => {
    const typed = parsePrice(levelText, board.trade.asset.exponent);
    if (typed === null || typed <= 0n) return;
    const level = roundToTick(typed, board.trade.asset.levelTick);
    const direction = directionFor(spot, level);
    if (direction === null) return;
    reset();
    onPick({ level, direction, deadline: active.deadline, side: active.side });
  };

  const buy = () => {
    if (!shares || !q || q.problem) return;
    faucet.reset();
    void runBuy(board.addrs, key, active.side, shares, `Buy ${yes ? 'Yes' : 'No'}`);
  };

  const busy = buying || faucet.state.status === 'pending';
  const noEdge = !yes && q && !q.problem && q.unitPrice >= 990_000_000_000n;

  return (
    <aside className="ticket" aria-labelledby="ticket-h">
      <h3 id="ticket-h" className="ticket__title">
        SOL {verb} {price(active.level)} by {when(active.deadline, nowSeconds)}
      </h3>
      <p className="t-small muted">{until(active.deadline - ladder.now)} · settled on Pyth&rsquo;s signed price</p>

      <div className="seg" role="group" aria-label="Side">
        <button type="button" aria-pressed={yes} onClick={() => setSide(Side.Yes)}>
          Yes, it touches
        </button>
        <button type="button" aria-pressed={!yes} onClick={() => setSide(Side.No)}>
          No, it never does
        </button>
      </div>

      <div className="ticket__fields">
        <div className="field">
          <label htmlFor="t-level">SOL price</label>
          <input
            id="t-level"
            inputMode="decimal"
            value={levelText}
            onChange={(e) => setLevelText(e.target.value)}
            onBlur={applyLevel}
            onKeyDown={(e) => e.key === 'Enter' && applyLevel()}
          />
        </div>
        <div className="field">
          <label htmlFor="t-payout">Payout if right, in USDC</label>
          <input id="t-payout" inputMode="decimal" value={payoutText} onChange={(e) => setPayoutText(e.target.value)} />
        </div>
      </div>

      {q && (
        <dl className="ticket__quote">
          <div>
            <dt>Chance of a touch</dt>
            <dd className="mono">{pct(q.probability)}</dd>
          </div>
          <div>
            <dt>Price per $1 of payout</dt>
            <dd className="mono">{q.unitPrice > 0n ? cents(q.unitPrice) : 'n/a'}</dd>
          </div>
          <div>
            <dt>You pay</dt>
            <dd className="mono ticket__cost">{q.cost > 0n ? usd(q.cost) : 'n/a'}</dd>
          </div>
          <div>
            <dt>You receive if right</dt>
            <dd className="mono">{usd(shares ?? 0n)}</dd>
          </div>
        </dl>
      )}

      {q?.problem && <p className="ticket__problem">{problemText(q.problem, board.trade.pool.params.minOrder)}</p>}
      {noEdge && (
        <p className="t-small muted">
          A touch this far is unlikely, so No costs nearly its payout: fair to the pool, little upside for you.
        </p>
      )}
      {q?.busy && yes && (
        <p className="t-small muted">The pool already covers a lot at this level, so Yes costs 1.25 times the chance here.</p>
      )}

      {!connected ? (
        <button type="button" className="btn btn--primary ticket__buy" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
          Connect a wallet to buy
        </button>
      ) : shortOfUsdc ? (
        <button type="button" className="btn btn--primary ticket__buy" onClick={() => void faucet.claim()} disabled={busy}>
          {busy ? 'Sending' : 'Get $1,000 test USDC'}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--primary ticket__buy"
          onClick={buy}
          disabled={busy || !q || q.problem !== null || q.cost === 0n}
        >
          {busy ? 'Confirm in your wallet' : q && q.cost > 0n ? `Buy ${yes ? 'Yes' : 'No'} for ${usd(q.cost)}` : `Buy ${yes ? 'Yes' : 'No'}`}
        </button>
      )}
      {q && !q.problem && q.cost > 0n && (
        <p className="t-small muted">
          Charged at most {usd(q.maxCost)} if the price moves before it lands. Opening a new market adds a small SOL deposit for
          its account.
        </p>
      )}
      {lowSol && (
        <p className="t-small">
          This wallet needs devnet SOL for fees:{' '}
          <a className="link" href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>
        </p>
      )}

      <div role="status" aria-live="polite" className="ticket__status">
        {prepError && <p className="ticket__problem">{prepError}</p>}
        {sent.status === 'done' && (
          <p className="t-small">
            {sent.label} landed.{' '}
            <Link className="link" href={`/tx/${sent.signature}`}>
              See the receipt
            </Link>
          </p>
        )}
        {sent.status === 'failed' && <p className="ticket__problem">{sent.message}</p>}
        {faucet.state.status === 'done' && (
          <p className="t-small">
            $1,000 of test USDC arrived.{' '}
            <a className="link" href={explorerTx(faucet.state.signature)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </p>
        )}
        {faucet.state.status === 'failed' && <p className="ticket__problem">{faucet.state.message}</p>}
      </div>
    </aside>
  );
}
