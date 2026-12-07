'use client';

// The button under every quote, and what happened after it: connect a wallet, get test
// USDC when the balance is short, or buy; then the receipt or the reason it failed.

import Link from 'next/link';

import { type BuyQuote, Side } from '@airbag/client';

import { type useBuy, useTestUsdc } from '@/hooks/use-buy';
import { usd } from '@/lib/format';
import { FEE_BPS, feeOn, feeText } from '@/lib/fee';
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
  connectLabel = 'Connect a wallet to buy',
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
  const fee = ready ? feeOn(q.cost) : 0n;
  const most = ready ? q.maxCost + feeOn(q.maxCost) : 0n;
  const shortOfUsdc = connected && ready && (usdc ?? 0n) < most;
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
          {sending ? 'Confirm in your wallet' : ready ? `${label} for ${usd(q.cost + fee)}` : label}
        </button>
      )}
      {ready && (
        <p className="t-small muted">
          {FEE_BPS > 0 ? `Includes Airbag's ${feeText} fee, ${usd(fee)}. ` : ''}If SOL moves before your order lands, the price can change a
          little. You will never be charged more than {usd(most)}.
          {opensMarket ? ' First trade on this market, so your wallet also pays a small SOL fee to open it.' : ''}
        </p>
      )}
      {lowSol && (
        <p className="t-small">
          You need a little devnet SOL for fees. Get some free at{' '}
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
            $1,000 test USDC added.{' '}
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
