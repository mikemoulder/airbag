'use client';

import { useState } from 'react';
import Link from 'next/link';

import { Direction, Side, marketKeyId, quoteBuy } from '@airbag/client';

import type { Board } from '@/hooks/use-board';
import { SLIPPAGE_BPS, problemText, useBuy, useTestUsdc } from '@/hooks/use-buy';
import { coverDirection, coverLevel, largestFitting } from '@/lib/cover';
import { cents, parseUsd, pct, price, until, usd, when } from '@/lib/format';
import { deadlineChoices } from '@/lib/ladder';
import type { ProtectPosition } from '@/lib/protect-types';
import { CONNECT_EVENT } from '@/components/wallet-button';

const DOLLAR = 1_000_000n;
const COVER_DEADLINES = ['1d', '3d', '7d'];

const dollars = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const sizeText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

export function CoverCard({ p, board, now, nowSeconds }: { p: ProtectPosition; board: Board; now: bigint; nowSeconds: number }) {
  const { buy, sent, reset, connected, prepError, busy } = useBuy();
  const faucet = useTestUsdc();
  const [deadlineId, setDeadlineId] = useState('1d');
  const [payoutText, setPayoutText] = useState<string | null>(null);

  const choices = deadlineChoices(now).filter((c) => COVER_DEADLINES.includes(c.id));
  const choice = choices.find((c) => c.id === deadlineId) ?? choices[0];
  if (!choice || p.liquidationLevel === null || p.liquidation === null) return null;

  const level = coverLevel(BigInt(p.liquidationLevel), p.side, board.trade.asset.levelTick);
  const direction = coverDirection(p.side) === 'down' ? Direction.Down : Direction.Up;
  const key = { level, deadline: choice.deadline, direction };
  const entry = board.byKey.get(marketKeyId(key.level, key.deadline, key.direction));
  const state = { ...board.trade, chainTime: now, market: entry?.data ?? null };
  const minOrder = board.trade.pool.params.minOrder;

  // What liquidation would cost, in whole dollars, and the most the pool takes on one market.
  const atStake = p.lossToLiquidation !== null ? BigInt(Math.ceil(p.lossToLiquidation)) * DOLLAR : 100n * DOLLAR;
  const wanted = atStake > minOrder ? atStake : minOrder;
  const poolLimit = largestFitting(minOrder, wanted, DOLLAR, (s) => quoteBuy(state, key, Side.Yes, s, SLIPPAGE_BPS).problem !== 'market-cap');
  const suggested = poolLimit > 0n && poolLimit < wanted ? poolLimit : wanted;

  const shares = payoutText === null ? suggested : parseUsd(payoutText);
  const q = shares && shares > 0n ? quoteBuy(state, key, Side.Yes, shares, SLIPPAGE_BPS) : null;
  const usdc = faucet.account.data?.usdc ?? null;
  const shortOfUsdc = connected && q && !q.problem && (usdc ?? 0n) < q.maxCost;
  const spot = board.trade.price.price;
  const distance = (Number(level) / Number(spot) - 1) * 100;
  const sending = busy || faucet.state.status === 'pending';

  const protect = () => {
    if (!shares || !q || q.problem) return;
    faucet.reset();
    void buy(board.addrs, key, Side.Yes, shares, 'Protect');
  };

  return (
    <article className="cover" aria-labelledby={`cover-${p.id}`}>
      <div className="cover__facts">
        <p className="t-label muted">Phoenix perp · subaccount {p.subaccount}</p>
        <h3 id={`cover-${p.id}`} className="cover__title">
          {p.side === 'long' ? 'Long' : 'Short'} {sizeText(p.size)} SOL at {dollars(p.entry)}
        </h3>
        <dl className="cover__dl">
          <div>
            <dt>Liquidated at</dt>
            <dd className="mono">
              {dollars(p.liquidation)} <span className="muted">({distance > 0 ? '+' : '−'}{Math.abs(distance).toFixed(1)}%)</span>
            </dd>
          </div>
          <div>
            <dt>Phoenix mark</dt>
            <dd className="mono">{p.mark !== null ? dollars(p.mark) : 'n/a'}</dd>
          </div>
          <div>
            <dt>Collateral</dt>
            <dd className="mono">{p.collateral !== null ? dollars(p.collateral) : 'n/a'}</dd>
          </div>
          <div>
            <dt>Lost by liquidation</dt>
            <dd className="mono">{p.lossToLiquidation !== null ? dollars(p.lossToLiquidation) : 'n/a'}</dd>
          </div>
        </dl>
        <p className="t-small muted">
          Liquidation price from Hawkeye, Phoenix&rsquo;s own risk view, simulated on mainnet
          {p.hawkeyeMs !== null ? ` in ${p.hawkeyeMs} ms` : ''}
          {p.computeUnits !== null ? ` (${p.computeUnits.toLocaleString('en-US')} compute units)` : ''}. It counts every position
          in the subaccount, since Phoenix margins them together.
        </p>
      </div>

      <div className="cover__form">
        <p className="cover__what">
          Pays {shares ? usd(shares) : '$0'} if SOL {direction === Direction.Down ? 'falls to' : 'rises to'} {price(level)} by{' '}
          {when(choice.deadline, nowSeconds)}
        </p>
        <div className="deadlines" role="group" aria-label="Cover until">
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              className="chip"
              aria-pressed={c.id === choice.id}
              onClick={() => {
                reset();
                setDeadlineId(c.id);
              }}
            >
              <span>{c.label}</span>
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={`payout-${p.id}`}>Payout if it touches, in USDC</label>
          <input
            id={`payout-${p.id}`}
            inputMode="decimal"
            value={payoutText ?? (Number(suggested) / 1e6).toFixed(0)}
            onChange={(e) => setPayoutText(e.target.value)}
          />
        </div>
        {poolLimit > 0n && poolLimit < wanted && payoutText === null && (
          <p className="t-small muted">
            The pool caps what it can lose on one market, so this covers {usd(poolLimit)} of the {usd(atStake)} at stake.
          </p>
        )}

        {q && (
          <dl className="ticket__quote">
            <div>
              <dt>Chance of a touch</dt>
              <dd className="mono">{pct(q.probability)}</dd>
            </div>
            <div>
              <dt>Price per $1</dt>
              <dd className="mono">{q.unitPrice > 0n ? cents(q.unitPrice) : 'n/a'}</dd>
            </div>
            <div>
              <dt>You pay</dt>
              <dd className="mono ticket__cost">{q.cost > 0n ? usd(q.cost) : 'n/a'}</dd>
            </div>
            <div>
              <dt>Covered for</dt>
              <dd className="mono">{until(choice.deadline - now)}</dd>
            </div>
          </dl>
        )}
        {q?.problem && <p className="ticket__problem">{problemText(q.problem, minOrder)}</p>}

        {!connected ? (
          <button type="button" className="btn btn--primary ticket__buy" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
            Connect a wallet to protect
          </button>
        ) : shortOfUsdc ? (
          <button type="button" className="btn btn--primary ticket__buy" onClick={() => void faucet.claim()} disabled={sending}>
            {sending ? 'Sending' : 'Get $1,000 test USDC'}
          </button>
        ) : (
          <button type="button" className="btn btn--primary ticket__buy" onClick={protect} disabled={sending || !q || q.problem !== null || q.cost === 0n}>
            {sending ? 'Confirm in your wallet' : q && q.cost > 0n ? `Protect for ${usd(q.cost)}` : 'Protect'}
          </button>
        )}

        <div role="status" aria-live="polite" className="ticket__status">
          {prepError && <p className="ticket__problem">{prepError}</p>}
          {sent.status === 'done' && (
            <p className="t-small">
              Protected.{' '}
              <Link className="link" href={`/tx/${sent.signature}`}>
                See the receipt
              </Link>
            </p>
          )}
          {sent.status === 'failed' && <p className="ticket__problem">{sent.message}</p>}
          {faucet.state.status === 'done' && <p className="t-small">$1,000 of test USDC arrived.</p>}
          {faucet.state.status === 'failed' && <p className="ticket__problem">{faucet.state.message}</p>}
        </div>
      </div>
    </article>
  );
}
