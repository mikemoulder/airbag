'use client';

import { useEffect, useRef, useState } from 'react';
import { useClient } from '@solana/react';
import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useWalletStatus,
  useWallets,
} from '@solana/kit-plugin-wallet/react';

import { FAUCET_USDC, useTestUsdc } from '@/hooks/use-buy';
import { DEMO_FUNDED_EVENT, DEMO_WALLET_NAME, type DemoFundResult } from '@/lib/demo-wallet';
import { useMounted } from '@/hooks/use-mounted';
import { short, usd } from '@/lib/format';
import { type AppClient, explorerTx } from '@/lib/kit';

/** Dispatched on window by any button that needs a wallet; opens the wallet panel. */
export const CONNECT_EVENT = 'airbag:connect';

export function WalletButton() {
  const client = useClient<AppClient>();
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const status = useWalletStatus(client);
  const connect = useConnect(client);
  const disconnect = useDisconnect(client);
  const faucet = useTestUsdc();
  const account = faucet.account;
  const mounted = useMounted();
  const [open, setOpen] = useState(false);
  const [demoNote, setDemoNote] = useState<{ text: string; error: boolean } | null>(null);
  const claimed = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const installed = wallets.filter((w) => w.name !== DEMO_WALLET_NAME);
  const demo = wallets.find((w) => w.name === DEMO_WALLET_NAME);
  const isDemo = connected?.wallet.name === DEMO_WALLET_NAME;
  const { mutate } = account;

  // The demo wallet asks the server for devnet SOL when it connects. On a grant, read the
  // balance again soon instead of waiting for the next refresh.
  useEffect(() => {
    const onFunded = (e: Event) => {
      const r = (e as CustomEvent<DemoFundResult>).detail;
      if (r.funded) {
        setDemoNote({ text: 'Sending devnet SOL for fees. Test USDC follows by itself.', error: false });
        for (const ms of [2_500, 6_000, 12_000]) setTimeout(() => void mutate(), ms);
      } else if (r.error || (r.message && !/already|enough SOL/.test(r.message))) {
        setDemoNote({ text: r.error ?? r.message ?? 'The demo wallet was not funded.', error: true });
      }
    };
    window.addEventListener(DEMO_FUNDED_EVENT, onFunded);
    return () => window.removeEventListener(DEMO_FUNDED_EVENT, onFunded);
  }, [mutate]);

  // A demo wallet that has SOL but no test USDC claims it once, without a click: it signs
  // without asking, so the visitor goes from nothing to ready to trade in one tap.
  const data = account.data;
  useEffect(() => {
    if (!isDemo || !data || claimed.current || faucet.state.status !== 'idle') return;
    if (data.lamports < 5_000_000n || (data.usdc !== null && data.usdc >= FAUCET_USDC / 10n)) return;
    claimed.current = true;
    void faucet.claim().then(() => {
      setDemoNote(null);
      for (const ms of [2_000, 6_000]) setTimeout(() => void mutate(), ms);
    });
  }, [isDemo, data, faucet, mutate]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Any "Connect a wallet" button on the page opens this panel.
  useEffect(() => {
    const onAsk = () => {
      setOpen(true);
      box.current?.querySelector('button')?.focus();
    };
    window.addEventListener(CONNECT_EVENT, onAsk);
    return () => window.removeEventListener(CONNECT_EVENT, onAsk);
  }, []);

  // The server always renders the wallet as still warming up; match it until mounted.
  const warming = !mounted || status === 'pending' || status === 'reconnecting';
  const label = !mounted
    ? 'Connect wallet'
    : connected
      ? short(connected.account.address)
      : status === 'connecting'
        ? 'Connecting'
        : 'Connect wallet';

  return (
    <div className="wallet" ref={box}>
      <button
        type="button"
        className="nav__link wallet__button"
        aria-expanded={open}
        aria-haspopup="true"
        disabled={warming}
        onClick={() => setOpen((v) => !v)}
      >
        {mounted && connected && <span className="wallet__dot" aria-hidden="true" />}
        {label}
      </button>
      {open && (
        <div className="wallet__panel" role="dialog" aria-label={connected ? 'Your wallet' : 'Choose a wallet'}>
          {!connected && installed.length > 0 && (
            <>
              <p className="t-label muted">Choose a wallet (devnet)</p>
              <ul className="wallet__list">
                {installed.map((w) => (
                  <li key={w.name}>
                    <button
                      type="button"
                      className="wallet__choice"
                      onClick={() => {
                        connect.dispatch(w);
                        setOpen(false);
                      }}
                    >
                      <img src={w.icon} alt="" width={24} height={24} />
                      {w.name}
                    </button>
                  </li>
                ))}
              </ul>
              {connect.error ? <p className="wallet__error">The wallet did not connect. Try again.</p> : null}
              <p className="t-small muted">
                Airbag runs on devnet. In Phantom, turn on Settings, Developer Settings, Testnet Mode; in Solflare, pick
                Devnet under Settings, Network.
              </p>
            </>
          )}
          {!connected && installed.length === 0 && (
            <p className="t-small">
              No Solana wallet in this browser. Install{' '}
              <a className="link" href="https://phantom.com/download" target="_blank" rel="noreferrer">Phantom</a>,{' '}
              <a className="link" href="https://solflare.com/download" target="_blank" rel="noreferrer">Solflare</a> or{' '}
              <a className="link" href="https://backpack.app/downloads" target="_blank" rel="noreferrer">Backpack</a>, switch it to
              devnet and reload.
            </p>
          )}
          {!connected && demo && (
            <div className="wallet__demo">
              <p className="t-label muted">{installed.length > 0 ? 'Or try it without your wallet' : 'Or try it now'}</p>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  claimed.current = false;
                  connect.dispatch(demo);
                  setOpen(false);
                }}
              >
                Use a demo wallet
              </button>
              <p className="t-small muted">
                A key kept in this browser, with test money only. Airbag sends it devnet SOL for fees and $1,000 of test USDC.
              </p>
            </div>
          )}
          {connected && (
            <>
              <p className="t-label muted">{connected.wallet.name} on devnet</p>
              {isDemo && (
                <p className="t-small muted">Kept in this browser and signs without asking. Test money only; clearing site data removes it.</p>
              )}
              {isDemo && demoNote && <p className={demoNote.error ? 'wallet__error' : 't-small'}>{demoNote.text}</p>}
              <p className="wallet__address mono">{connected.account.address}</p>
              <dl className="wallet__balances">
                <div>
                  <dt className="t-label muted">Test USDC</dt>
                  <dd className="mono">{account.data ? (account.data.usdc === null ? '$0.00' : usd(account.data.usdc)) : '…'}</dd>
                </div>
                <div>
                  <dt className="t-label muted">SOL for fees</dt>
                  <dd className="mono">{account.data ? (Number(account.data.lamports) / 1e9).toFixed(3) : '…'}</dd>
                </div>
              </dl>
              {!isDemo && account.data && account.data.lamports < 5_000_000n && (
                <p className="t-small">
                  No devnet SOL for fees yet. Check the wallet is on devnet, then get some at{' '}
                  <a className="link" href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>, or
                  disconnect and use a demo wallet.
                </p>
              )}
              {!connected.supportedTransactionVersions.has(1) && (
                <p className="t-small muted">This wallet signs v0 transactions; Airbag sends it those.</p>
              )}
              <div className="wallet__actions">
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => void faucet.claim()} disabled={faucet.state.status === 'pending'}>
                  {faucet.state.status === 'pending' ? 'Sending' : 'Get $1,000 test USDC'}
                </button>
                <button type="button" className="link wallet__disconnect" onClick={() => { disconnect.dispatch(); setOpen(false); }}>
                  Disconnect
                </button>
              </div>
              {faucet.state.status === 'done' && (
                <p className="t-small">
                  Test USDC sent.{' '}
                  <a className="link" href={explorerTx(faucet.state.signature)} target="_blank" rel="noreferrer">View transaction</a>
                </p>
              )}
              {faucet.state.status === 'failed' && <p className="wallet__error">{faucet.state.message}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
