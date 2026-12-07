'use client';

// The order ticket, laid out the way people already know from prediction markets: the
// question, Yes or No with its price, how much to spend, and what that wins. The program
// trades in payout ($1 per share), so the amount is turned into shares at the live price.

import { useEffect, useState } from 'react';

import { type BuyQuote, Direction, Side, directionFor, marketKeyId, premiumBudget, quoteBuy, roundToTick } from '@airbag/client';

import type { Board } from '@/hooks/use-board';
import { SLIPPAGE_BPS, problemText, useBuy } from '@/hooks/use-buy';
import { cents, parsePrice, parseUsd, pct, price, until, usd, when } from '@/lib/format';
import { BuyAction } from '@/components/buy-action';
import { largestFitting } from '@/lib/cover';
import { FEE_BPS } from '@/lib/fee';

import type { Ladder } from './use-ladder';

export type Pick = { level: bigint; direction: Direction; deadline: bigint; side: Side };

const CENT = 10_000n; // $0.01 of payout, in USDC base units
const QUICK = [5, 25, 100];

/**
 * The payout (shares) that spending `amount` buys at the live price: the largest whole-cent
 * payout whose cost fits. When that payout is more than the pool may lose on one market (a far
 * level at a fraction of a cent), the order shrinks to the most the market can pay: `capped`.
 */
export function sharesFor(
  amount: bigint,
  quote: (shares: bigint) => BuyQuote,
): { shares: bigint; q: BuyQuote; capped: boolean } | null {
  if (amount <= 0n) return null;
  const probe = quote(1_000_000n);
  if (probe.unitPrice <= 0n) return { shares: 0n, q: probe, capped: false };
  // unitPrice is per $1 of payout, scaled by 1e12.
  let shares = ((amount * 1_000_000_000_000n) / probe.unitPrice / CENT) * CENT;
  let q = quote(shares);
  for (let i = 0; i < 4 && shares > 0n && q.cost > amount; i++) {
    shares = ((shares * amount) / q.cost / CENT) * CENT - CENT;
    q = quote(shares);
  }
  if (q.problem === 'market-cap') {
    const most = largestFitting(CENT, shares, CENT, (n) => quote(n).problem !== 'market-cap');
    if (most > 0n) return { shares: most, q: quote(most), capped: true };
  }
  return shares > 0n ? { shares, q, capped: false } : null;
}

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
  const buying = useBuy();
  const { reset } = buying;
  const [amountText, setAmountText] = useState('25');
  const [levelText, setLevelText] = useState('');

  const spot = board.trade.price.price;
  const fallback = ladder.up[ladder.up.length - 1] ?? ladder.down[0];
  const active: Pick | null =
    pick && pick.deadline === ladder.deadline
      ? pick
      : fallback
        ? { level: pick?.level ?? fallback.level, direction: pick?.direction ?? fallback.direction, deadline: ladder.deadline, side: pick?.side ?? Side.Yes }
        : null;

  useEffect(() => {
    if (active) setLevelText((Number(active.level) / 1e8).toFixed(2));
    // Only when the chosen level changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.level]);

  if (!active) return null;

  const key = { level: active.level, deadline: active.deadline, direction: active.direction };
  const entry = board.byKey.get(marketKeyId(key.level, key.deadline, key.direction));
  const tradeState = { ...board.trade, chainTime: ladder.now, market: entry?.data ?? null };
  const quote = (side: Side) => (s: bigint) => quoteBuy(tradeState, key, side, s, SLIPPAGE_BPS);
  const yesPrice = quote(Side.Yes)(1_000_000n);
  const noPrice = quote(Side.No)(1_000_000n);

  const amount = parseUsd(amountText);
  // The amount covers premium and fee together.
  const sized = amount ? sharesFor(premiumBudget(amount, FEE_BPS), quote(active.side)) : null;
  const shares = sized?.shares ?? null;
  const q = sized?.q ?? null;

  const yes = active.side === Side.Yes;
  const up = active.direction === Direction.Up;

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
    void buying.buy(board.addrs, key, active.side, shares, `Buy ${yes ? 'Yes' : 'No'}`);
  };

  const profit = shares && q && q.cost > 0n ? shares - q.cost : null;

  return (
    <section className="ticket" aria-labelledby="ticket-h">
      <div className="ticket__head">
        <h3 id="ticket-h" className="ticket__title">
          Will SOL {up ? 'reach' : 'drop to'} {price(active.level)} by {when(active.deadline, nowSeconds)}?
        </h3>
        <span className="ui-meta">
          Closes {until(active.deadline - ladder.now)} · {pct(yesPrice.probability)} chance
        </span>
      </div>

      <div className="ticket__grid">
        <div className="ticket__form">
          <div className="seg seg--sides" role="group" aria-label="Side">
            <button type="button" className="side side--yes" aria-pressed={yes} onClick={() => setSide(Side.Yes)}>
              Yes <span className="mono">{yesPrice.unitPrice > 0n ? cents(yesPrice.unitPrice) : 'n/a'}</span>
            </button>
            <button type="button" className="side side--no" aria-pressed={!yes} onClick={() => setSide(Side.No)}>
              No <span className="mono">{cents(noPrice.unitPrice)}</span>
            </button>
          </div>
          <p className="ticket__explain">
            {yes
              ? `Yes wins if SOL ${up ? 'goes up to' : 'goes down to'} ${price(active.level)} at any moment before the deadline.`
              : `No wins if SOL never ${up ? 'goes up to' : 'goes down to'} ${price(active.level)} before the deadline.`}
          </p>
          <div className="field">
            <label htmlFor="t-amount">Amount</label>
            <div className="money">
              <span className="money__sign">$</span>
              <input id="t-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
            </div>
            <div className="quick" role="group" aria-label="Quick amounts">
              {QUICK.map((n) => (
                <button key={n} type="button" className="chip-btn" onClick={() => setAmountText(String(n))}>
                  ${n}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="t-level">Price level (type any)</label>
            <div className="money">
              <span className="money__sign">$</span>
              <input
                id="t-level"
                inputMode="decimal"
                value={levelText}
                onChange={(e) => setLevelText(e.target.value)}
                onBlur={applyLevel}
                onKeyDown={(e) => e.key === 'Enter' && applyLevel()}
              />
            </div>
          </div>
        </div>

        <div className="ticket__side">
          <div className="win">
            <span className="win__label">To win</span>
            <b className="win__amount mono">{shares ? usd(shares) : '$0.00'}</b>
            {profit !== null && profit > 0n && <span className="win__profit">+{usd(profit)} profit if {yes ? 'Yes' : 'No'} wins</span>}
          </div>
          {q && !q.problem && (
            <dl className="ticket__terms ticket__terms--quiet">
              <div>
                <dt>Avg. price</dt>
                <dd className="mono">{q.unitPrice > 0n ? cents(q.unitPrice) : 'n/a'}</dd>
              </div>
              <div>
                <dt>Shares</dt>
                <dd className="mono">{shares ? (Number(shares) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '0'}</dd>
              </div>
            </dl>
          )}

          {sized?.capped && q && (
            <p className="ticket__note">
              This market can pay out at most {usd(shares ?? 0n)} right now, so your order is {usd(q.cost)} instead.
            </p>
          )}
          {q?.problem && <p className="ticket__problem">{problemText(q.problem, board.trade.pool.params.minOrder)}</p>}
          {!yes && q && !q.problem && q.unitPrice >= 990_000_000_000n && (
            <p className="ticket__note">SOL is very unlikely to get there, so No costs almost what it pays.</p>
          )}
          {q?.busy && yes && <p className="ticket__note">Lots of Yes already sold at this price, so it costs a bit more here.</p>}

          <BuyAction q={q} buying={buying} label={`Buy ${yes ? 'Yes' : 'No'}`} onBuy={buy} opensMarket={!entry} />
        </div>
      </div>
    </section>
  );
}
