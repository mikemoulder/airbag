'use client';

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

import { CoverCard } from './cover-card';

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

  const mine = mounted && connected ? (connected.account.address as string) : null;
  const wallet = chosen ?? mine;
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
    setChosen(text);
  };
  const pick = (w: string) => {
    setTyped(w);
    setTypedError(null);
    setChosen(w);
  };

  const now = board ? chainNow(board, nowSeconds) : null;

  return (
    <div className="protect">
      <form className="lookup" onSubmit={lookUp}>
        <label htmlFor="p-wallet" className="lookup__label">
          Phoenix wallet
        </label>
        <div className="lookup__row">
          <input
            id="p-wallet"
            className="mono"
            placeholder={mine ?? 'Paste any Solana address'}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" className="btn btn--secondary">
            Look up
          </button>
        </div>
        {typedError && <p className="ticket__problem">{typedError}</p>}
        <p className="t-small muted lookup__hint">
          Phoenix positions are public. {mine && chosen && chosen !== mine ? (
            <button type="button" className="textlink" onClick={() => { setTyped(''); setChosen(null); }}>Back to your wallet</button>
          ) : mine ? 'Showing your connected wallet.' : 'Connect the wallet you trade with, or'}{' '}
          try a public trader: <button type="button" className="textlink" onClick={() => pick(SAMPLE_WALLETS[0])}>a SOL short</button>,{' '}
          <button type="button" className="textlink" onClick={() => pick(SAMPLE_WALLETS[1])}>a SOL long</button>.
        </p>
      </form>

      {!wallet ? null : !data ? (
        <p className="t-body muted protect__state">
          {error ? error.message : isLoading ? 'Reading Phoenix positions and asking Hawkeye for liquidation prices.' : ''}
        </p>
      ) : (
        <>
          <p className={`t-small protect__source${data.source === 'recorded' ? ' protect__source--recorded' : ''}`}>
            {data.source === 'live' ? (
              <>Live from Phoenix for {short(data.wallet)}, read at {utcTime(data.fetchedAt)}.</>
            ) : (
              <>
                <strong>Recorded</strong>: Phoenix&rsquo;s answer for {short(data.wallet)} saved at {utcTime(data.fetchedAt)} on{' '}
                {data.fetchedAt.slice(0, 10)}. {data.note}
              </>
            )}
          </p>

          {data.positions.length === 0 && (
            <p className="t-body protect__state">
              No open SOL perp on Phoenix for this wallet{data.others.length > 0 ? '' : ', and nothing else open either'}.
            </p>
          )}
          <div className="protect__list">
            {data.positions.map((p) =>
              p.status === 'found' && board && now !== null ? (
                <CoverCard key={p.id} p={p} board={board} now={now} nowSeconds={nowSeconds} />
              ) : (
                <article key={p.id} className="cover cover--plain">
                  <h3 className="cover__title">
                    {p.side === 'long' ? 'Long' : 'Short'} {p.size} SOL at ${p.entry.toFixed(2)}
                  </h3>
                  <p className="t-body muted">{p.status === 'found' ? 'Loading the pool’s prices.' : STATUS_TEXT[p.status]}</p>
                </article>
              ),
            )}
          </div>

          {data.others.length > 0 && (
            <p className="t-small muted protect__others">
              Also open, not covered yet because Airbag lists SOL only:{' '}
              {data.others.map((o) => `${o.symbol} ${o.side} ${o.size.toLocaleString('en-US', { maximumFractionDigits: 4 })}`).join(' · ')}
              {data.truncated ? ' · and more' : ''}.
            </p>
          )}
        </>
      )}

      {board && <Positions board={board} nowSeconds={nowSeconds} />}

      <p className="t-small muted protect__fine">
        Airbag pays when Pyth&rsquo;s signed SOL price touches the level, and never checks whether Phoenix liquidated anyone.
        Phoenix liquidates on its own mark price, which tracks Pyth closely but not exactly. Phoenix positions are read from
        mainnet; Airbag runs on devnet, so cover here is bought with test USDC.
      </p>
    </div>
  );
}
