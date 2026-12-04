'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { type Instruction, type TransactionSigner } from '@solana/kit';

import {
  Direction,
  LP_VIRTUAL_ASSETS,
  LP_VIRTUAL_SHARES,
  exposureOf,
  freeCapital,
  lpDepositInstructions,
  lpWithdrawInstructions,
  netAssetValue,
  sharesForDeposit,
  usdcForShares,
  withdrawableShares,
} from '@airbag/client';

import { CONNECT_EVENT } from '@/components/wallet-button';
import { useAccountState } from '@/hooks/use-account';
import { type Board, useBoard, useNowSeconds, usePythStream } from '@/hooks/use-board';
import { usePoolShares } from '@/hooks/use-pool';
import { useSend } from '@/hooks/use-send';
import { parseUsd, price, usd, when } from '@/lib/format';

import { CrashChart, crashCurve } from './crash-chart';

const ONE_SHARE = 1_000_000_000n; // LP shares have 9 decimals

function AppBar({ children }: { children?: React.ReactNode }) {
  return (
    <div className="app__bar">
      <span className="ui-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ui-title">Airbag</span>
      <span className="ui-meta">Pool</span>
      <span className="ui-spacer" />
      {children}
    </div>
  );
}

/** The pool as one window, the board's app frame: the vault and its liquidity providers on the
 * left (the numbers, then deposit and withdraw), the crash test and the book of open markets on
 * the right. Every number is read live from devnet. Panel titles are labels, as in the kit's UI
 * fragments: the page's one heading is its h1. */
export function PoolView() {
  usePythStream();
  const { data: board, error } = useBoard();
  const nowSeconds = useNowSeconds();
  const { data: shares } = usePoolShares();
  const markets = board?.markets;
  // Exposures change when a market trades or passes its deadline, not with every tick.
  const ended = markets?.filter((m) => nowSeconds > Number(m.data.deadline)).length ?? 0;
  const book = useMemo(() => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    return (markets ?? [])
      .map((m) => ({ address: m.address, m: m.data, e: exposureOf(m.data, now) }))
      .filter((r) => r.e !== null)
      .sort((a, b) => Number(b.m.level - a.m.level));
  }, [markets, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  const exposures = useMemo(() => book.map((r) => r.e!), [book]);
  const spot = board?.trade.price.price ?? 0n;
  const reserved = board?.trade.pool.reserved ?? 0n;
  const { summary } = useMemo(() => crashCurve(exposures, spot, reserved), [exposures, spot, reserved]);

  if (!board) {
    return (
      <div className="ui app app--single pool-app fill" aria-busy="true">
        <AppBar />
        <div className="app__wait">
          <p className="muted">{error ? 'Devnet is not answering; retrying.' : 'Reading the pool from devnet.'}</p>
        </div>
      </div>
    );
  }

  const pool = board.trade.pool;
  const vault = board.trade.vaultBalance;
  const nav = netAssetValue(pool, vault);
  const free = freeCapital(pool, vault);
  const supply = shares?.supply ?? null;
  const perShare = supply !== null ? usdcForShares(ONE_SHARE, supply, nav) : null;
  const usedBps = vault > 0n ? Number((pool.reserved * 10_000n) / vault) : 0;

  return (
    <div className="ui app pool-app fill">
      <AppBar>
        <span className="ui-meta">
          {book.length} market{book.length === 1 ? '' : 's'} with money at stake
        </span>
      </AppBar>
      <div className="app__strip pool-strip" role="group" aria-label="The USDC vault, read live">
        <dl className="pool-strip__nums">
          <div>
            <dt>In the vault</dt>
            <dd className="mono">{usd(vault)}</dd>
          </div>
          <div>
            <dt>Held back</dt>
            <dd className="mono">{usd(pool.reserved)}</dd>
          </div>
          <div>
            <dt>Free to withdraw</dt>
            <dd className="mono">{usd(free)}</dd>
          </div>
          <div>
            <dt>Net asset value</dt>
            <dd className="mono">{usd(nav)}</dd>
          </div>
          <div>
            <dt>Per LP share</dt>
            <dd className="mono">{perShare !== null ? `$${(Number(perShare) / 1e6).toFixed(4)}` : '…'}</dd>
          </div>
        </dl>
        <div className="meter" role="img" aria-label={`Held back ${usd(pool.reserved)} of ${usd(vault)} in the vault`}>
          <div className="meter__track">
            <span className="meter__fill" style={{ width: `${Math.max(0.4, Math.min(100, usedBps / 100))}%` }} />
          </div>
          <span className="meter__text">{(usedBps / 100).toFixed(2)}% of the vault held back for open markets</span>
        </div>
      </div>
      <div className="app__pane app__pane--list">
        <LiquidityPanel board={board} supply={supply} mine={shares?.mine ?? null} nav={nav} free={free} perShare={perShare} />
      </div>
      <div className="app__pane app__pane--open">
        <section className="ticket" aria-labelledby="crash-h">
          <div className="ticket__head">
            <p id="crash-h" className="ticket__title">
              Crash test: SOL moves and stays there
            </p>
            <span className="ui-meta">{summary}</span>
          </div>
          <CrashChart exposures={exposures} spot={spot} reserved={pool.reserved} />
        </section>
        {book.length > 0 && (
          <section className="ticket pool-book" aria-labelledby="book-h">
            <div className="ticket__head">
              <p id="book-h" className="ticket__title">
                Money at stake, market by market
              </p>
            </div>
            <table className="booktable">
              <thead>
                <tr>
                  <th scope="col">Market</th>
                  <th scope="col">Yes out</th>
                  <th scope="col">No out</th>
                  <th scope="col">Held back</th>
                </tr>
              </thead>
              <tbody>
                {book.map(({ address, m }) => (
                  <tr key={address}>
                    <td>
                      <Link className="link" href={`/market/${address}`}>
                        SOL {m.direction === Direction.Up ? 'rises to' : 'falls to'} {price(m.level)} by{' '}
                        {when(m.deadline, nowSeconds)}
                      </Link>
                      {m.status.__kind !== 'Open' ? (
                        <span className="t-small muted"> · settled, paying out</span>
                      ) : nowSeconds > Number(m.deadline) ? (
                        <span className="t-small muted"> · ended, settling on what happened</span>
                      ) : null}
                    </td>
                    <td className="mono">{usd(m.yesShares)}</td>
                    <td className="mono">{usd(m.noShares)}</td>
                    <td className="mono">{usd(m.reserved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </div>
  );
}

/** Deposit and withdraw: shares at net asset value, withdrawals capped by what open markets still
 * need (withdrawableShares mirrors the program's check). */
function LiquidityPanel({
  board,
  supply,
  mine,
  nav,
  free,
  perShare,
}: {
  board: Board;
  supply: bigint | null;
  mine: bigint | null;
  nav: bigint;
  free: bigint;
  perShare: bigint | null;
}) {
  const account = useAccountState();
  const [mode, setMode] = useState<'in' | 'out'>('in');
  const [depositText, setDepositText] = useState('1000');
  const [withdrawText, setWithdrawText] = useState('');

  const connected = account.connected;
  const usdc = account.data?.usdc ?? 0n;
  const deposit = parseUsd(depositText);
  const depositShares = deposit && supply !== null ? sharesForDeposit(deposit, supply, nav) : null;

  const held = mine ?? 0n;
  const heldValue = supply !== null ? usdcForShares(held, supply, nav) : 0n;
  const maxShares = supply !== null ? withdrawableShares(held, supply, nav, free) : 0n;
  const maxOut = supply !== null ? usdcForShares(maxShares, supply, nav) : 0n;
  const wanted = parseUsd(withdrawText);
  // Shares to burn for the amount typed, rounded up, then cut to what can leave now.
  const burn =
    wanted && supply !== null
      ? (() => {
          const sh = (wanted * (supply + LP_VIRTUAL_SHARES) + nav + LP_VIRTUAL_ASSETS - 1n) / (nav + LP_VIRTUAL_ASSETS);
          return sh < maxShares ? sh : maxShares;
        })()
      : 0n;
  const sharesText = (n: bigint) => (Number(n) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 });

  return (
    <section className="ticket lp-panel" id="lp" aria-labelledby="lp-h">
      <div className="ticket__head">
        <p id="lp-h" className="ticket__title">
          Earn the premiums: deposit for LP shares
        </p>
        <span className="ui-meta">
          {perShare !== null ? `One share is worth $${(Number(perShare) / 1e6).toFixed(4)} now` : 'Reading the share price'}
          {connected ? ` · yours: ${sharesText(held)}, worth ${usd(heldValue)}` : ''}
        </span>
      </div>
      <div className="seg" role="group" aria-label="Deposit or withdraw">
        <button type="button" aria-pressed={mode === 'in'} onClick={() => setMode('in')}>
          Deposit
        </button>
        <button type="button" aria-pressed={mode === 'out'} onClick={() => setMode('out')}>
          Withdraw
        </button>
      </div>
      {mode === 'in' ? (
        <>
          <div className="field">
            <label htmlFor="lp-in">USDC to deposit</label>
            <input id="lp-in" inputMode="decimal" value={depositText} onChange={(e) => setDepositText(e.target.value)} />
          </div>
          <dl className="ticket__terms">
            <div>
              <dt>You get</dt>
              <dd className="mono">{depositShares !== null ? `${sharesText(depositShares)} shares` : 'n/a'}</dd>
            </div>
            <div>
              <dt>Your test USDC</dt>
              <dd className="mono">{connected ? usd(usdc) : 'n/a'}</dd>
            </div>
          </dl>
          <LpAction
            label={deposit ? `Add ${usd(deposit)} to the pool` : 'Add to the pool'}
            connectLabel="Add to the pool with a Solana wallet"
            disabled={!deposit || deposit <= 0n || deposit > usdc}
            build={(signer) => lpDepositInstructions({ provider: signer, addrs: board.addrs, amount: deposit ?? 0n })}
          />
          {connected && deposit !== null && deposit > usdc && (
            <p className="ticket__problem">That is more test USDC than this wallet holds.</p>
          )}
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="lp-out">USDC to withdraw</label>
            <input
              id="lp-out"
              inputMode="decimal"
              placeholder={maxOut > 0n ? (Number(maxOut) / 1e6).toFixed(2) : '0'}
              value={withdrawText}
              onChange={(e) => setWithdrawText(e.target.value)}
            />
          </div>
          <dl className="ticket__terms">
            <div>
              <dt>Your shares</dt>
              <dd className="mono">{connected ? sharesText(held) : 'n/a'}</dd>
            </div>
            <div>
              <dt>Can leave now</dt>
              <dd className="mono">{connected ? usd(maxOut) : 'n/a'}</dd>
            </div>
          </dl>
          <LpAction
            label={burn > 0n && supply !== null ? `Withdraw ${usd(usdcForShares(burn, supply, nav))}` : 'Withdraw'}
            connectLabel="Withdraw with a Solana wallet"
            disabled={burn === 0n}
            build={(signer) => lpWithdrawInstructions({ provider: signer, addrs: board.addrs, shares: burn })}
          />
        </>
      )}
      <p className="ticket__note">
        Shares are priced at net asset value, so a deposit neither gains nor loses from positions already open. Only USDC that no
        open market needs can leave.
      </p>
    </section>
  );
}

function LpAction({
  label,
  connectLabel,
  disabled,
  build,
}: {
  label: string;
  connectLabel: string;
  disabled: boolean;
  build: (signer: TransactionSigner) => Promise<Instruction[]>;
}) {
  const { state, send, connected } = useSend();
  const [prepError, setPrepError] = useState<string | null>(null);
  if (!connected) {
    return (
      <button
        type="button"
        className="btn btn--secondary ticket__buy"
        onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}
      >
        {connectLabel}
      </button>
    );
  }
  const run = async () => {
    if (!connected.signer) return;
    setPrepError(null);
    try {
      await send(label, await build(connected.signer));
    } catch (error) {
      setPrepError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <>
      <button
        type="button"
        className="btn btn--primary ticket__buy"
        onClick={() => void run()}
        disabled={disabled || state.status === 'pending'}
      >
        {state.status === 'pending' ? 'Confirm in your wallet' : label}
      </button>
      <div role="status" aria-live="polite" className="ticket__status">
        {prepError && <p className="ticket__problem">{prepError}</p>}
        {state.status === 'done' && (
          <p className="t-small">
            Done.{' '}
            <Link className="link" href={`/tx/${state.signature}`}>
              See the receipt
            </Link>
          </p>
        )}
        {state.status === 'failed' && <p className="ticket__problem">{state.message}</p>}
      </div>
    </>
  );
}
