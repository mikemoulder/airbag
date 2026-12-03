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

import { CrashChart } from './crash-chart';

const ONE_SHARE = 1_000_000_000n; // LP shares have 9 decimals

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

  if (!board) return <p className="t-body muted">{error ? 'Devnet is not answering; retrying.' : 'Reading the pool from devnet.'}</p>;

  const pool = board.trade.pool;
  const vault = board.trade.vaultBalance;
  const nav = netAssetValue(pool, vault);
  const free = freeCapital(pool, vault);
  const supply = shares?.supply ?? null;
  const perShare = supply !== null ? usdcForShares(ONE_SHARE, supply, nav) : null;
  const usedBps = vault > 0n ? Number((pool.reserved * 10_000n) / vault) : 0;

  return (
    <div className="poolv">
      <dl className="kpis">
        <div className="kpi">
          <dt>In the vault</dt>
          <dd className="kpi__v">{usd(vault)}</dd>
          <dd className="t-small muted">test USDC, on chain</dd>
        </div>
        <div className="kpi">
          <dt>Held back</dt>
          <dd className="kpi__v">{usd(pool.reserved)}</dd>
          <dd className="t-small muted">every market&rsquo;s worst outcome, summed</dd>
        </div>
        <div className="kpi">
          <dt>Free to withdraw</dt>
          <dd className="kpi__v">{usd(free)}</dd>
          <dd className="t-small muted">vault minus held back</dd>
        </div>
        <div className="kpi">
          <dt>Net asset value</dt>
          <dd className="kpi__v">{usd(nav)}</dd>
          <dd className="t-small muted">vault minus open positions at model value</dd>
        </div>
        <div className="kpi">
          <dt>Per LP share</dt>
          <dd className="kpi__v">{perShare !== null ? `$${(Number(perShare) / 1e6).toFixed(4)}` : '…'}</dd>
          <dd className="t-small muted">priced at net asset value</dd>
        </div>
      </dl>

      <div className="meter" role="img" aria-label={`Held back ${usd(pool.reserved)} of ${usd(vault)} in the vault`}>
        <div className="meter__track">
          <span className="meter__fill" style={{ width: `${Math.max(0.4, Math.min(100, usedBps / 100))}%` }} />
        </div>
        <p className="t-small">
          Held back <strong>{usd(pool.reserved)}</strong> of {usd(vault)} ({(usedBps / 100).toFixed(2)}%).
          The program refuses any buy that would leave the vault short of every market&rsquo;s worst outcome, so each payout is in
          the vault before anyone can win it.
        </p>
      </div>

      <section className="poolv__section" aria-labelledby="crash-h">
        <h2 id="crash-h" className="market__h2">
          Crash test
        </h2>
        <p className="t-body poolv__lead">
          What the pool pays if SOL moves to a price and stays there until every deadline. A move touches every level on the way, and
          those markets pay Yes; the rest end untouched and pay No.
        </p>
        {exposures.length > 0 ? (
          <CrashChart exposures={exposures} spot={board.trade.price.price} reserved={pool.reserved} />
        ) : (
          <p className="t-body muted">No open positions: at any price the pool pays nothing.</p>
        )}
      </section>

      {book.length > 0 && (
        <section className="poolv__section" aria-labelledby="book-h">
          <h2 id="book-h" className="market__h2">
            Money at stake, market by market
          </h2>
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
                      SOL {m.direction === Direction.Up ? 'rises to' : 'falls to'} {price(m.level)} by {when(m.deadline, nowSeconds)}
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

      <LiquidityBox board={board} supply={supply} mine={shares?.mine ?? null} nav={nav} free={free} />
    </div>
  );
}

function LiquidityBox({ board, supply, mine, nav, free }: { board: Board; supply: bigint | null; mine: bigint | null; nav: bigint; free: bigint }) {
  const account = useAccountState();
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
          const s = (wanted * (supply + LP_VIRTUAL_SHARES) + nav + LP_VIRTUAL_ASSETS - 1n) / (nav + LP_VIRTUAL_ASSETS);
          return s < maxShares ? s : maxShares;
        })()
      : 0n;

  return (
    <section className="poolv__section lp" aria-labelledby="lp-h">
      <h2 id="lp-h" className="market__h2">
        Provide liquidity
      </h2>
      <p className="t-body poolv__lead">
        Liquidity providers are the house: they take the other side of every market and keep its premiums. Shares are priced at net
        asset value, and only money no outcome needs can be withdrawn.
      </p>
      <div className="lp__grid">
        <div className="ticket lp__card">
          <h3 className="ticket__title">Deposit</h3>
          <div className="ticket__fields ticket__fields--one">
            <div className="field">
              <label htmlFor="lp-in">USDC to deposit</label>
              <input id="lp-in" inputMode="decimal" value={depositText} onChange={(e) => setDepositText(e.target.value)} />
            </div>
          </div>
          <p className="t-small muted">
            {depositShares !== null ? `You get ${(Number(depositShares) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 })} shares.` : ''}
            {connected ? ` Your test USDC: ${usd(usdc)}.` : ''}
          </p>
          <LpAction
            label={deposit ? `Deposit ${usd(deposit)}` : 'Deposit'}
            disabled={!deposit || deposit <= 0n || deposit > usdc}
            build={(signer) => lpDepositInstructions({ provider: signer, addrs: board.addrs, amount: deposit ?? 0n })}
          />
          {connected && deposit !== null && deposit > usdc && <p className="t-small">That is more test USDC than this wallet holds.</p>}
        </div>
        <div className="ticket lp__card">
          <h3 className="ticket__title">Withdraw</h3>
          <p className="t-small">
            {connected
              ? `You hold ${(Number(held) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 })} shares, worth ${usd(heldValue)}. Up to ${usd(maxOut)} can leave now.`
              : 'Connect a wallet to see your shares.'}
          </p>
          <div className="ticket__fields ticket__fields--one">
            <div className="field">
              <label htmlFor="lp-out">USDC to withdraw</label>
              <input id="lp-out" inputMode="decimal" placeholder={maxOut > 0n ? (Number(maxOut) / 1e6).toFixed(2) : '0'} value={withdrawText} onChange={(e) => setWithdrawText(e.target.value)} />
            </div>
          </div>
          <LpAction
            label={burn > 0n && supply !== null ? `Withdraw ${usd(usdcForShares(burn, supply, nav))}` : 'Withdraw'}
            disabled={burn === 0n}
            build={(signer) => lpWithdrawInstructions({ provider: signer, addrs: board.addrs, shares: burn })}
          />
        </div>
      </div>
    </section>
  );
}

function LpAction({ label, disabled, build }: { label: string; disabled: boolean; build: (signer: TransactionSigner) => Promise<Instruction[]> }) {
  const { state, send, connected } = useSend();
  const [prepError, setPrepError] = useState<string | null>(null);
  if (!connected) {
    return (
      <button type="button" className="btn btn--secondary ticket__buy" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
        {label.split(' ')[0]} with a Solana wallet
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
      <button type="button" className="btn btn--primary ticket__buy" onClick={() => void run()} disabled={disabled || state.status === 'pending'}>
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
