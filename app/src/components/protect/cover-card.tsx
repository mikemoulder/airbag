'use client';

// The Protect window's two halves for one Phoenix position: what Phoenix says about it (the
// facts, left pane) and the cover the pool sells for it (the ticket, right pane). The cover is a
// Yes at the liquidation price, rounded toward spot so a touch comes before liquidation, sized
// to the loss at liquidation and capped by a binary search over quoteBuy, which mirrors the
// program's own loss-cap check.

import { useState } from 'react';

import { Direction, Side, marketKeyId, quoteBuy } from '@airbag/client';

import type { Board } from '@/hooks/use-board';
import { SLIPPAGE_BPS, problemText, useBuy } from '@/hooks/use-buy';
import { coverDirection, coverLevel, largestFitting } from '@/lib/cover';
import { cents, parseUsd, pct, price, until, usd, when } from '@/lib/format';
import { deadlineChoices } from '@/lib/ladder';
import type { ProtectPosition } from '@/lib/protect-types';
import { BuyAction } from '@/components/buy-action';

const DOLLAR = 1_000_000n;
const COVER_DEADLINES = ['1d', '3d', '7d'];

export const dollars = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const sizeText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** The cover's level and direction: the liquidation price on the pool's tick grid, toward spot. */
function coverOf(p: ProtectPosition, board: Board) {
  if (p.liquidationLevel === null) return null;
  return {
    level: coverLevel(BigInt(p.liquidationLevel), p.side, board.trade.asset.levelTick),
    direction: coverDirection(p.side) === 'down' ? Direction.Down : Direction.Up,
  };
}

/** Phoenix's numbers for the position, with how far the cover's level sits from SOL now. */
export function PositionFacts({ p, board }: { p: ProtectPosition; board: Board | undefined }) {
  const cover = board ? coverOf(p, board) : null;
  const distance = cover && board ? (Number(cover.level) / Number(board.trade.price.price) - 1) * 100 : null;
  return (
    <div className="pos-facts">
      <dl className="ticket__terms">
        <div>
          <dt>Liquidated at</dt>
          <dd className="mono">
            {p.liquidation !== null ? dollars(p.liquidation) : 'n/a'}
            {distance !== null && (
              <span className="muted">
                {' '}
                ({distance > 0 ? '+' : '−'}
                {Math.abs(distance).toFixed(1)}%)
              </span>
            )}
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
      <p className="ticket__note">
        Liquidation price from Hawkeye, Phoenix&rsquo;s own risk view, simulated on mainnet
        {p.hawkeyeMs !== null ? ` in ${p.hawkeyeMs} ms` : ''}
        {p.computeUnits !== null ? ` (${p.computeUnits.toLocaleString('en-US')} compute units)` : ''}. It counts every position in
        subaccount {p.subaccount}, since Phoenix margins them together.
      </p>
    </div>
  );
}

/** The cover for one position: deadline, payout, the pool's terms and the buy. */
export function CoverTicket({ p, board, now, nowSeconds }: { p: ProtectPosition; board: Board; now: bigint; nowSeconds: number }) {
  const buying = useBuy();
  const { reset } = buying;
  const [deadlineId, setDeadlineId] = useState('1d');
  const [payoutText, setPayoutText] = useState<string | null>(null);

  const choices = deadlineChoices(now).filter((c) => COVER_DEADLINES.includes(c.id));
  const choice = choices.find((c) => c.id === deadlineId) ?? choices[0];
  const cover = coverOf(p, board);
  if (!choice || !cover) return null;

  const { level, direction } = cover;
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

  const protect = () => {
    if (!shares || !q || q.problem) return;
    void buying.buy(board.addrs, key, Side.Yes, shares, 'Protect');
  };

  return (
    <section className="ticket" aria-labelledby={`cover-${p.id}`}>
      <div className="ticket__head">
        <h3 id={`cover-${p.id}`} className="ticket__title">
          Pays {shares ? usd(shares) : '$0'} if SOL {direction === Direction.Down ? 'falls to' : 'rises to'} {price(level)} by{' '}
          {when(choice.deadline, nowSeconds)}
        </h3>
        <span className="ui-meta">{until(choice.deadline - now)} of cover · settled on Pyth&rsquo;s signed price</span>
      </div>
      <div className="ticket__grid">
        <div className="ticket__form">
          <div className="field">
            <span className="field__label" id={`until-${p.id}`}>
              Cover until
            </span>
            <div className="seg seg--sm" role="group" aria-labelledby={`until-${p.id}`}>
              {choices.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={c.id === choice.id}
                  aria-label={`${c.label}, until ${when(c.deadline, nowSeconds)}`}
                  onClick={() => {
                    reset();
                    setDeadlineId(c.id);
                  }}
                >
                  {c.id}
                </button>
              ))}
            </div>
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
          <p className="ticket__note">
            {poolLimit > 0n && poolLimit < wanted && payoutText === null
              ? `The pool caps what it can lose on one market, so this covers ${usd(poolLimit)} of the ${usd(atStake)} at stake.`
              : `Sized to what liquidation would cost: ${usd(atStake)}.`}
          </p>
        </div>
        <div className="ticket__side">
          {q && (
            <dl className="ticket__terms">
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
          <BuyAction
            q={q}
            buying={buying}
            label="Protect"
            onBuy={protect}
            opensMarket={!entry}
            connectLabel="Buy cover with a Solana wallet"
            doneText="Protected."
          />
          <p className="ticket__note">
            Airbag pays when Pyth&rsquo;s signed SOL price touches the level and never checks whether Phoenix liquidated anyone.
            Phoenix liquidates on its own mark price, which tracks Pyth closely but not exactly.
          </p>
        </div>
      </div>
    </section>
  );
}
