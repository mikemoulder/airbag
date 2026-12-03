'use client';

// The button under every quote, and what happened after it: connect a wallet, get test
// USDC when the balance is short, or buy; then the receipt or the reason it failed.

import Link from 'next/link';

import { type BuyQuote, Side } from '@airbag/client';

import { type useBuy, useTestUsdc } from '@/hooks/use-buy';
import { usd } from '@/lib/format';
import { explorerTx } from '@/lib/links';
import { CONNECT_EVENT } from '@/components/wallet-button';

/** Under this many lamports (0.01 SOL) a wallet may not cover fees and a market's rent. */
const LOW_SOL = 10_000_000n;

export function BuyAction({
  q,
  buying,
  label,
  onBuy,
  opensMarket,
  connectLabel = 'Buy with a Solana wallet',
  doneText = 'Bought.',
}: {
  q: BuyQuote | null;
  buying: ReturnType<typeof useBuy>;
  label: string;
  onBuy: () => void;
  opensMarket: boolean;
  connectLabel?: string;
  doneText?: string;
}) {
  const faucet = useTestUsdc();
  const { connected, sent, prepError, busy } = buying;
  const ready = q !== null && q.problem === null && q.cost > 0n;
  const usdc = faucet.account.data?.usdc ?? null;
  const lamports = faucet.account.data?.lamports;
  const shortOfUsdc = connected && ready && (usdc ?? 0n) < q.maxCost;
  const lowSol = connected && lamports !== undefined && lamports < LOW_SOL;
  const sending = busy || faucet.state.status === 'pending';

  return (
    <>
      {!connected ? (
        <button type="button" className="btn btn--primary ticket__buy" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
          {connectLabel}
        </button>
      ) : shortOfUsdc ? (
        <button
          type="button"
          className="btn btn--primary ticket__buy"
          onClick={() => {
            buying.reset();
            void faucet.claim();
          }}
          disabled={sending}
        >
          {sending ? 'Sending' : 'Get $1,000 test USDC'}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--primary ticket__buy"
          onClick={() => {
            faucet.reset();
            onBuy();
          }}
          disabled={sending || !ready}
        >
          {sending ? 'Confirm in your wallet' : ready ? `${label} for ${usd(q.cost)}` : label}
        </button>
      )}
      {ready && (
        <p className="t-small muted">
          Charged at most {usd(q.maxCost)} if SOL moves {q.side === Side.Yes ? 'toward' : 'away from'} the level before it lands:
          room for a two-standard-deviation move over a minute.
          {opensMarket ? ' Opening a new market adds a small SOL deposit for its account.' : ''}
        </p>
      )}
      {lowSol && (
        <p className="t-small">
          This wallet needs devnet SOL for fees:{' '}
          <a className="link" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
            faucet.solana.com
          </a>
        </p>
      )}

      <div role="status" aria-live="polite" className="ticket__status">
        {prepError && <p className="ticket__problem">{prepError}</p>}
        {sent.status === 'done' && (
          <p className="t-small">
            {doneText}{' '}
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
    </>
  );
}
