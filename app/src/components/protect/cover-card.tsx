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
import { type ChartLine, PriceChart } from '@/components/price-chart';
import { feeOn } from '@/lib/fee';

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

/** Phoenix's numbers for the position, on a real SOL chart with the entry and the liquidation line. */
export function PositionFacts({ p, board }: { p: ProtectPosition; board: Board | undefined }) {
  const cover = board ? coverOf(p, board) : null;
  const spot = board ? Number(board.trade.price.price) / 1e8 : null;
  const level = cover ? Number(cover.level) / 1e8 : null;
  const distance = level !== null && spot !== null ? (level / spot - 1) * 100 : null;
  return (
    <div className="pos-facts">
      <dl className="ticket__terms">
        <div>
          <dt>Liquidation price</dt>
          <dd className="mono risk">
            {p.liquidation !== null ? dollars(p.liquidation) : 'n/a'}
            {distance !== null && (
              <span className="muted">
                {' '}
                ({Math.abs(distance).toFixed(1)}% {distance > 0 ? 'above' : 'below'} now)
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>You would lose</dt>
          <dd className="mono">{p.lossToLiquidation !== null ? dollars(p.lossToLiquidation) : 'n/a'}</dd>
        </div>
        <div>
          <dt>Margin in the account</dt>
          <dd className="mono">{p.collateral !== null ? dollars(p.collateral) : 'n/a'}</dd>
        </div>
        <div>
          <dt>Phoenix price now</dt>
          <dd className="mono">{p.mark !== null ? dollars(p.mark) : 'n/a'}</dd>
        </div>
      </dl>
      <p className="ticket__note">
        The liquidation price is the price where Phoenix closes your trade and keeps your margin. It comes from Hawkeye,
        Phoenix&rsquo;s own risk engine{p.hawkeyeMs !== null ? `, read in ${p.hawkeyeMs} ms` : ''}, and counts every trade in this
        account, because Phoenix shares margin between them.
      </p>
    </div>
  );
}

/** The trade on a real SOL chart: its entry and the liquidation price the cover pays at. */
export function PositionChart({ p, board }: { p: ProtectPosition; board: Board }) {
  const cover = coverOf(p, board);
  const spot = Number(board.trade.price.price) / 1e8;
  const lines: ChartLine[] = [];
  if (p.entry !== null) lines.push({ price: p.entry, label: 'Entry', tone: 'muted' });
  if (cover) lines.push({ price: Number(cover.level) / 1e8, label: 'Liquidation, cover pays', tone: 'risk' });
  return (
    <PriceChart
      range="12d"
      live={{ price: spot, time: Number(board.trade.price.publishTime) }}
      lines={lines}
      height={230}
      label={`SOL price with this trade's entry${p.entry !== null ? ` at ${dollars(p.entry)}` : ''} and liquidation price${p.liquidation !== null ? ` at ${dollars(p.liquidation)}` : ''}`}
    />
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
        <p id={`cover-${p.id}`} className="ticket__title">
          Pays {shares ? usd(shares) : '$0'} if SOL {direction === Direction.Down ? 'drops to' : 'reaches'} {price(level)} by{' '}
          {when(choice.deadline, nowSeconds)}
        </p>
        <span className="ui-meta">Cover ends {until(choice.deadline - now)}</span>
      </div>
      <div className="ticket__grid">
        <div className="ticket__form">
          <div className="field">
            <span className="field__label" id={`until-${p.id}`}>
              How long
            </span>
            <div className="seg seg--sm seg--6" role="group" aria-labelledby={`until-${p.id}`}>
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
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor={`payout-${p.id}`}>Payout if SOL gets there</label>
            <div className="money">
              <span className="money__sign">$</span>
              <input
                id={`payout-${p.id}`}
                inputMode="decimal"
                value={payoutText ?? (Number(suggested) / 1e6).toFixed(0)}
                onChange={(e) => setPayoutText(e.target.value)}
              />
            </div>
          </div>
          <p className="ticket__note">
            {poolLimit > 0n && poolLimit < wanted && payoutText === null
              ? `The pool limits how much it pays on one market, so this covers ${usd(poolLimit)} of the ${usd(atStake)} you would lose.`
              : `Set to what you would lose if liquidated, ${usd(atStake)}. You can change it.`}
          </p>
        </div>
        <div className="ticket__side">
          <div className="win win--pay">
            <span className="win__label">You pay</span>
            <b className="win__amount mono">{q && q.cost > 0n ? usd(q.cost + feeOn(q.cost)) : '$0.00'}</b>
            <span className="win__profit">
              Get {shares ? usd(shares) : '$0'} back if SOL hits {price(level)} {until(choice.deadline - now)}
            </span>
          </div>
          {q && !q.problem && (
            <p className="ticket__note">
              Chance it happens: {pct(q.probability)}. That is why cover this far away is cheap.
            </p>
          )}
          {q?.problem && <p className="ticket__problem">{problemText(q.problem, minOrder)}</p>}
          <BuyAction
            q={q}
            buying={buying}
            label="Buy cover"
            onBuy={protect}
            opensMarket={!entry}
            connectLabel="Connect a wallet to buy cover"
            doneText="You're covered."
          />
          <p className="ticket__note">
            Cover pays on Pyth&rsquo;s SOL price, not on what happens inside Phoenix. Phoenix uses its own price, which follows Pyth
            closely but not exactly, so in rare cases one can trigger without the other.
          </p>
        </div>
      </div>
    </section>
  );
}
