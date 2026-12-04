'use client';

import Link from 'next/link';

import { Direction, claimsOpenAt } from '@airbag/client';

import { useAccountState } from '@/hooks/use-account';
import { type Board, chainNow } from '@/hooks/use-board';
import { price, until, usd, when } from '@/lib/format';

/** `label`: the title as a label, for a window under a page's h1 (Protect), where an h3 would skip a level. */
export function Positions({ board, nowSeconds, label = false }: { board: Board; nowSeconds: number; label?: boolean }) {
  const account = useAccountState();
  if (!account.connected || !account.data || account.data.positions.length === 0) return null;

  const now = chainNow(board, nowSeconds);
  const markets = new Map(board.markets.map((m) => [m.address as string, m.data]));
  const params = board.trade.pool.params;
  const rows = account.data.positions
    .map((p) => ({ p, m: markets.get(p.data.market as string) }))
    .filter((r) => r.m)
    .sort((a, b) => Number(a.m!.deadline - b.m!.deadline));

  return (
    <section className="mine" aria-labelledby="mine-h">
      {label ? (
        <p id="mine-h" className="mine__title">
          Your open positions
        </p>
      ) : (
        <h3 id="mine-h" className="mine__title">
          Your open positions
        </h3>
      )}
      <ul className="mine__list">
        {rows.map(({ p, m }) => {
          const market = m!;
          const dir = market.direction === Direction.Up ? 'rises to' : 'falls to';
          const status = market.status;
          let state: string;
          if (status.__kind === 'Open') {
            state = now < market.deadline ? `Open, ends ${until(market.deadline - now)}` : 'Deadline passed: settling as No unless a touch is proven';
          } else if (status.__kind === 'ResolvedYes') {
            const opens = claimsOpenAt(status, params.challengeSecs) ?? 0n;
            state = now < opens
              ? `Touched at ${price(status.price)}: paying ${until(opens - now)}`
              : `Touched at ${price(status.price)}: payout on its way`;
          } else {
            state = 'Ended untouched: No pays, payout on its way';
          }
          return (
            <li key={p.address} className="mine__row">
              <Link className="link" href={`/market/${p.data.market}`}>
                SOL {dir} {price(market.level)} by {when(market.deadline, nowSeconds)}
              </Link>
              <span className="mono">
                {p.data.yesShares > 0n && `Yes pays ${usd(p.data.yesShares)}`}
                {p.data.yesShares > 0n && p.data.noShares > 0n && ' · '}
                {p.data.noShares > 0n && `No pays ${usd(p.data.noShares)}`}
              </span>
              <span className="t-small muted">{state}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
