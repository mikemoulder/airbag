'use client';

import { useEffect, useRef, useState } from 'react';
import { type Address } from '@solana/kit';
import { useClient } from '@solana/react';
import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useWalletStatus,
  useWallets,
} from '@solana/kit-plugin-wallet/react';
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token';

import { getDevnetClaimTestUsdcInstruction } from '@airbag/client';

import { useAccountState } from '@/hooks/use-account';
import { useMounted } from '@/hooks/use-mounted';
import { useSend } from '@/hooks/use-send';
import { short, usd } from '@/lib/format';
import { type AppClient, addresses, explorerTx } from '@/lib/kit';

/** Dispatched on window by any button that needs a wallet; opens the wallet panel. */
export const CONNECT_EVENT = 'airbag:connect';
const FAUCET_USDC = 1_000_000_000n; // $1,000 of test USDC

export function WalletButton() {
  const client = useClient<AppClient>();
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const status = useWalletStatus(client);
  const connect = useConnect(client);
  const disconnect = useDisconnect(client);
  const account = useAccountState();
  const faucet = useSend();
  const mounted = useMounted();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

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

  const claim = async () => {
    if (!connected?.signer || !account.data) return;
    const addrs = await addresses();
    const signer = connected.signer;
    await faucet.send('Get test USDC', [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: signer,
        ata: account.data.usdcAccount,
        owner: connected.account.address as Address,
        mint: addrs.usdcMint,
      }),
      getDevnetClaimTestUsdcInstruction({
        claimer: signer,
        testUsdcMint: addrs.usdcMint,
        claimerUsdc: account.data.usdcAccount,
        amount: FAUCET_USDC,
      }),
    ]);
  };

  return (
    <div className="wallet" ref={box}>
      <button
        type="button"
        className="btn btn--secondary wallet__button"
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
          {!connected && wallets.length > 0 && (
            <>
              <p className="t-label muted">Choose a wallet (devnet)</p>
              <ul className="wallet__list">
                {wallets.map((w) => (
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
            </>
          )}
          {!connected && wallets.length === 0 && (
            <p className="t-small">
              No Solana wallet in this browser. Install{' '}
              <a className="link" href="https://phantom.com/download" target="_blank" rel="noreferrer">Phantom</a>,{' '}
              <a className="link" href="https://solflare.com/download" target="_blank" rel="noreferrer">Solflare</a> or{' '}
              <a className="link" href="https://backpack.app/downloads" target="_blank" rel="noreferrer">Backpack</a>, switch it to
              devnet and reload.
            </p>
          )}
          {connected && (
            <>
              <p className="t-label muted">{connected.wallet.name} on devnet</p>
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
              {!connected.supportedTransactionVersions.has(1) && (
                <p className="t-small muted">This wallet signs v0 transactions; Airbag sends it those.</p>
              )}
              <div className="wallet__actions">
                <button type="button" className="btn btn--secondary btn--sm" onClick={claim} disabled={faucet.state.status === 'pending'}>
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
