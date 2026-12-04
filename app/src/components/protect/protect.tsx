'use client';

// Protect as one window, the board's app-frame: Phoenix on the left (the wallet, its SOL perps
// and Hawkeye's numbers for the one picked), the cover on the right (the ticket, then the
// trader's own positions). With no wallet connected it opens on a public Phoenix trader, named
// as such, so the window always shows a real position.

import { type FormEvent, useState } from 'react';
import useSWR from 'swr';
import { isAddress } from '@solana/kit';
import { useClient } from '@solana/react';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';

import { chainNow, useBoard, useNowSeconds, usePythStream } from '@/hooks/use-board';
import { useMounted } from '@/hooks/use-mounted';
import { short } from '@/lib/format';
import type { AppClient } from '@/lib/kit';
import { type ProtectPosition, type ProtectView, SAMPLE_WALLETS } from '@/lib/protect-types';
import { Positions } from '@/components/board/positions';

import { CoverTicket, PositionFacts, dollars, sizeText } from './cover-card';

async function readProtect(wallet: string): Promise<ProtectView> {
  const res = await fetch(`/api/protect/${wallet}`);
  const body = (await res.json()) as ProtectView & { error?: string };
  if (!res.ok || body.error) throw new Error(body.error ?? `Phoenix lookup failed (${res.status})`);
  return body;
}

const utcTime = (iso: string) => `${new Date(iso).toISOString().slice(11, 19)} UTC`;

const STATUS_TEXT: Record<Exclude<ProtectPosition['status'], 'found'>, string> = {
  already_liquidatable: 'Phoenix would liquidate this position now: there is no price left to cover.',
  no_price_in_bounds: 'Phoenix finds no liquidation price in the range it models: the collateral covers any move it checks.',
  no_position: 'Phoenix’s risk view shows no position here any more. It may have just closed.',
  error: 'Hawkeye did not answer for this position. Try again in a moment.',
};

export function Protect() {
  usePythStream();
  const { data: board } = useBoard();
  const nowSeconds = useNowSeconds();
  const client = useClient<AppClient>();
  const connected = useConnectedWallet(client);
  const mounted = useMounted();
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [typedError, setTypedError] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);

  const mine = mounted && connected ? (connected.account.address as string) : null;
  // A public trader until a wallet is connected or looked up.
  const wallet = chosen ?? mine ?? (mounted ? SAMPLE_WALLETS[0] : null);
  const sample = wallet !== null && wallet !== mine && (SAMPLE_WALLETS as readonly string[]).includes(wallet);
  const { data, error, isLoading } = useSWR(wallet ? ['airbag:protect', wallet] : null, ([, w]) => readProtect(w), {
    refreshInterval: 30_000,
    revalidateOnFocus: false,
  });

  const lookUp = (e: FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!isAddress(text)) {
      setTypedError('That is not a Solana address.');
      return;
    }
    setTypedError(null);
    setPickedId(null);
    setChosen(text);
  };
  const pick = (w: string) => {
    setTyped('');
    setTypedError(null);
    setPickedId(null);
    setChosen(w);
  };

  const now = board ? chainNow(board, nowSeconds) : null;
  const shown = data && data.wallet === wallet ? data : null;
  const positions = shown?.positions ?? [];
  const picked = positions.find((p) => p.id === pickedId) ?? positions[0] ?? null;

  return (
    <div className="ui app protect-app fill">
      <div className="app__bar">
        <span className="ui-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="ui-title">Airbag</span>
        <span className="ui-meta">Protect</span>
        <span className="ui-spacer" />
        {shown && (
          <span className={`ui-meta protect-app__source${shown.source === 'recorded' ? ' protect-app__source--recorded' : ''}`}>
            {shown.source === 'live'
              ? `Live from Phoenix · read ${utcTime(shown.fetchedAt)}`
              : `Recorded from Phoenix on ${shown.fetchedAt.slice(0, 10)}`}
          </span>
        )}
      </div>

      <div className="app__pane app__pane--list">
        <form className="app__tools lookup-bar" onSubmit={lookUp}>
          <label htmlFor="p-wallet" className="lookup-bar__label">
            Wallet
          </label>
          <input
            id="p-wallet"
            placeholder={mine ? short(mine) : 'Any Solana wallet on Phoenix'}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="p-wallet-status"
            aria-invalid={typedError ? true : undefined}
          />
          <button type="submit" className="btn btn--secondary">
            Find positions
          </button>
          <p id="p-wallet-status" role="status" className="lookup-bar__status ticket__problem">
            {typedError}
          </p>
        </form>

        <div className="protect-app__body">
          <p className="protect-app__hint">
            {sample
              ? `Showing a public Phoenix trader, ${short(wallet!)}. Positions are public: look up any wallet${mine ? '' : ', or connect yours'}.`
              : wallet && wallet === mine
                ? `Showing your connected wallet, ${short(wallet)}.`
                : wallet
                  ? `Showing ${short(wallet)}.`
                  : ''}
          </p>
          <div className="protect-app__samples" role="group" aria-label="Wallets to look up">
            <span className="protect-app__hint">Public traders, positions change:</span>
            {SAMPLE_WALLETS.map((w) => (
              <button key={w} type="button" className="chip-btn mono" aria-pressed={wallet === w} onClick={() => pick(w)}>
                {short(w)}
              </button>
            ))}
            {mine && wallet !== mine && (
              <button type="button" className="chip-btn" onClick={() => pick(mine)}>
                Your wallet
              </button>
            )}
          </div>

          {!shown ? (
            <p className="protect-app__state">
              {error ? error.message : isLoading || wallet ? 'Reading Phoenix positions and asking Hawkeye for liquidation prices.' : ''}
            </p>
          ) : positions.length === 0 ? (
            <p className="protect-app__state">
              No open SOL perp on Phoenix for this wallet{shown.others.length > 0 ? '' : ', and nothing else open either'}.
            </p>
          ) : (
            <>
              {shown.source === 'recorded' && shown.note && <p className="ticket__note">{shown.note}</p>}
              <div className="pos-list" role="group" aria-label="SOL perps on Phoenix">
                <div className="pos-list__head" aria-hidden="true">
                  <span>SOL-PERP</span>
                  <span className="pos-row__num">Entry</span>
                  <span className="pos-row__num">Liquidation</span>
                </div>
                {positions.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="pos-row"
                    aria-pressed={picked?.id === p.id}
                    onClick={() => setPickedId(p.id)}
                  >
                    <span className="pos-row__what">
                      <b>
                        {p.side === 'long' ? 'Long' : 'Short'} {sizeText(p.size)} SOL
                      </b>
                      <span className="ui-meta">Subaccount {p.subaccount}</span>
                    </span>
                    <span className="pos-row__num mono">{dollars(p.entry)}</span>
                    <span className="pos-row__num mono">{p.liquidation !== null ? dollars(p.liquidation) : 'none'}</span>
                  </button>
                ))}
              </div>
              {picked && picked.status === 'found' && <PositionFacts p={picked} board={board} />}
            </>
          )}

          {shown && shown.others.length > 0 && (
            <p className="ticket__note">
              Also open, not covered because Airbag lists SOL only:{' '}
              {shown.others.map((o) => `${o.symbol} ${o.side} ${o.size.toLocaleString('en-US', { maximumFractionDigits: 4 })}`).join(' · ')}
              {shown.truncated ? ' · and more' : ''}.
            </p>
          )}
        </div>
      </div>

      <div className="app__pane app__pane--open">
        {picked && picked.status === 'found' && board && now !== null ? (
          <CoverTicket key={`${wallet}:${picked.id}`} p={picked} board={board} now={now} nowSeconds={nowSeconds} />
        ) : picked && picked.status !== 'found' ? (
          <section className="ticket" aria-labelledby="cover-none-h">
            <div className="ticket__head">
              <p id="cover-none-h" className="ticket__title">
                No cover for this position
              </p>
            </div>
            <p className="ticket__note">{STATUS_TEXT[picked.status]}</p>
          </section>
        ) : (
          <section className="ticket" aria-labelledby="cover-how-h">
            <div className="ticket__head">
              <p id="cover-how-h" className="ticket__title">
                How the cover pays
              </p>
              <span className="ui-meta">One Yes at the liquidation price</span>
            </div>
            <ol className="shot__steps">
              <li>
                <span className="shot__dot" />
                Airbag reads the position and Hawkeye&rsquo;s liquidation price
              </li>
              <li>
                <span className="shot__dot" />
                You buy a Yes at that price, for one, three or seven days
              </li>
              <li>
                <span className="shot__dot shot__dot--on" />
                If Pyth&rsquo;s SOL price touches it, the pool pays you in USDC
              </li>
            </ol>
          </section>
        )}
        {board && <Positions board={board} nowSeconds={nowSeconds} label />}
      </div>
    </div>
  );
}
