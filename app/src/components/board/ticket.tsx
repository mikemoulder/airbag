'use client';

import { useEffect, useState } from 'react';
import { useClient } from '@solana/react';
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token';
import { type Address } from '@solana/kit';

import {
  type BuyProblem,
  Direction,
  PYTH_SOL_USD_DEVNET,
  Side,
  buyInstructions,
  directionFor,
  fetchMaybePosition,
  getDevnetClaimTestUsdcInstruction,
  marketAndPosition,
  marketKeyId,
  quoteBuy,
  readTradeState,
  roundToTick,
} from '@airbag/client';

import { useAccountState } from '@/hooks/use-account';
import type { Board } from '@/hooks/use-board';
import { useSend } from '@/hooks/use-send';
import { cents, parsePrice, parseUsd, pct, price, until, usd, when } from '@/lib/format';
import { type AppClient, explorerTx } from '@/lib/kit';
import { CONNECT_EVENT } from '@/components/wallet-button';

import type { Ladder } from './use-ladder';

export type Pick = { level: bigint; direction: Direction; deadline: bigint; side: Side };

/** Room for the price to move between the quote and the slot the buy lands in. */
const SLIPPAGE_BPS = 300;

export function problemText(problem: BuyProblem, minOrder: bigint): string {
  switch (problem) {
    case 'buys-paused':
      return 'The pool has paused new buys.';
    case 'asset-disabled':
      return 'SOL markets are paused.';
    case 'level-off-grid':
      return 'Prices go in steps of one cent.';
    case 'deadline-off-grid':
    case 'deadline-out-of-range':
      return 'Deadlines run from 5 minutes to 7 days out. Pick a deadline again.';
    case 'price-rejected':
      return 'The latest Pyth price failed a check (its confidence band is too wide). The next update comes within a minute.';
    case 'price-stale':
      return 'The Pyth price is over a minute old. Devnet updates come about every 30 seconds; try again shortly.';
    case 'wrong-direction':
    case 'already-touched':
      return 'SOL is already past this price, so this market would settle at once.';
    case 'market-not-open':
      return 'This market has settled.';
    case 'market-expired':
      return 'This deadline has passed.';
    case 'order-too-small':
      return `The smallest order pays ${usd(minOrder)}.`;
    case 'yes-not-offered':
      return 'Yes is not sold at 99¢ or more: the touch is close to certain.';
    case 'market-cap':
      return 'That puts more of the pool on one market than it allows. Try a smaller payout.';
  }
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
  const client = useClient<AppClient>();
  const account = useAccountState();
  const { state: sent, send, reset, connected } = useSend();
  const [payoutText, setPayoutText] = useState('100');
  const [levelText, setLevelText] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [prepError, setPrepError] = useState<string | null>(null);

  const spot = board.trade.price.price;
  const fallback = ladder.up[ladder.up.length - 1] ?? ladder.down[0];
  const active: Pick | null =
    pick ?? (fallback ? { level: fallback.level, direction: fallback.direction, deadline: ladder.deadline, side: Side.Yes } : null);

  useEffect(() => {
    if (active) setLevelText((Number(active.level) / 1e8).toFixed(2));
    // Only when the chosen level changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.level]);

  if (!active) return null;

  const shares = parseUsd(payoutText);
  const key = { level: active.level, deadline: active.deadline, direction: active.direction };
  const entry = board.byKey.get(marketKeyId(key.level, key.deadline, key.direction));
  const tradeState = { ...board.trade, chainTime: ladder.now, market: entry?.data ?? null };
  const q = shares && shares > 0n ? quoteBuy(tradeState, key, active.side, shares, SLIPPAGE_BPS) : null;

  const yes = active.side === Side.Yes;
  const verb = active.direction === Direction.Up ? 'rises to' : 'falls to';
  const usdc = account.data?.usdc ?? null;
  const shortOfUsdc = connected && q && !q.problem && (usdc ?? 0n) < q.maxCost;
  const lowSol = connected && account.data && account.data.lamports < 10_000_000n;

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

  const claimUsdc = async () => {
    if (!connected?.signer || !account.data) return;
    await send('Get test USDC', [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: connected.signer,
        ata: account.data.usdcAccount,
        owner: connected.account.address as Address,
        mint: board.addrs.usdcMint,
      }),
      getDevnetClaimTestUsdcInstruction({
        claimer: connected.signer,
        testUsdcMint: board.addrs.usdcMint,
        claimerUsdc: account.data.usdcAccount,
        amount: 1_000_000_000n,
      }),
    ]);
  };

  const buy = async () => {
    if (!connected?.signer || !shares || !q || q.problem) return;
    setPreparing(true);
    setPrepError(null);
    reset();
    try {
      const owner = connected.account.address as Address;
      const { market, position } = await marketAndPosition(board.addrs, key, owner);
      // Quote again from what the program will read, so the bound covers the latest price.
      const [fresh, existing] = await Promise.all([
        readTradeState(client.rpc, board.addrs, market),
        fetchMaybePosition(client.rpc, position),
      ]);
      const fq = quoteBuy(fresh, key, active.side, shares, SLIPPAGE_BPS);
      if (fq.problem) {
        setPrepError(problemText(fq.problem, fresh.pool.params.minOrder));
        return;
      }
      const instructions = await buyInstructions({
        buyer: connected.signer,
        addrs: board.addrs,
        key,
        side: active.side,
        shares,
        maxCost: fq.maxCost,
        priceAccount: PYTH_SOL_USD_DEVNET,
        createMarket: fresh.market === null,
        openPosition: !existing.exists,
      });
      setPreparing(false);
      await send(`Buy ${yes ? 'Yes' : 'No'}`, instructions);
    } catch (error) {
      setPrepError(error instanceof Error ? error.message : String(error));
    } finally {
      setPreparing(false);
    }
  };

  const busy = preparing || sent.status === 'pending';
  const noEdge = !yes && q && !q.problem && q.unitPrice >= 990_000_000_000n;

  return (
    <aside className="ticket" aria-labelledby="ticket-h">
      <h3 id="ticket-h" className="ticket__title">
        SOL {verb} {price(active.level)} by {when(active.deadline, nowSeconds)}
      </h3>
      <p className="t-small muted">{until(active.deadline - ladder.now)} · settled on Pyth&rsquo;s signed price</p>

      <div className="seg" role="group" aria-label="Side">
        <button type="button" aria-pressed={yes} onClick={() => setSide(Side.Yes)}>
          Yes, it touches
        </button>
        <button type="button" aria-pressed={!yes} onClick={() => setSide(Side.No)}>
          No, it never does
        </button>
      </div>

      <div className="ticket__fields">
        <div className="field">
          <label htmlFor="t-level">SOL price</label>
          <input
            id="t-level"
            inputMode="decimal"
            value={levelText}
            onChange={(e) => setLevelText(e.target.value)}
            onBlur={applyLevel}
            onKeyDown={(e) => e.key === 'Enter' && applyLevel()}
          />
        </div>
        <div className="field">
          <label htmlFor="t-payout">Payout if right, in USDC</label>
          <input id="t-payout" inputMode="decimal" value={payoutText} onChange={(e) => setPayoutText(e.target.value)} />
        </div>
      </div>

      {q && (
        <dl className="ticket__quote">
          <div>
            <dt>Chance of a touch</dt>
            <dd className="mono">{pct(q.probability)}</dd>
          </div>
          <div>
            <dt>Price per $1 of payout</dt>
            <dd className="mono">{q.unitPrice > 0n ? cents(q.unitPrice) : 'n/a'}</dd>
          </div>
          <div>
            <dt>You pay</dt>
            <dd className="mono ticket__cost">{q.cost > 0n ? usd(q.cost) : 'n/a'}</dd>
          </div>
          <div>
            <dt>You receive if right</dt>
            <dd className="mono">{usd(shares ?? 0n)}</dd>
          </div>
        </dl>
      )}

      {q?.problem && <p className="ticket__problem">{problemText(q.problem, board.trade.pool.params.minOrder)}</p>}
      {noEdge && (
        <p className="t-small muted">
          A touch this far is unlikely, so No costs nearly its payout: fair to the pool, little upside for you.
        </p>
      )}
      {q?.busy && yes && (
        <p className="t-small muted">The pool already covers a lot at this level, so Yes costs 1.25 times the chance here.</p>
      )}

      {!connected ? (
        <button type="button" className="btn btn--primary ticket__buy" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
          Connect a wallet to buy
        </button>
      ) : shortOfUsdc ? (
        <button type="button" className="btn btn--primary ticket__buy" onClick={claimUsdc} disabled={busy}>
          {busy ? 'Sending' : 'Get $1,000 test USDC'}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--primary ticket__buy"
          onClick={buy}
          disabled={busy || !q || q.problem !== null || q.cost === 0n}
        >
          {busy ? 'Confirm in your wallet' : q && q.cost > 0n ? `Buy ${yes ? 'Yes' : 'No'} for ${usd(q.cost)}` : `Buy ${yes ? 'Yes' : 'No'}`}
        </button>
      )}
      {q && !q.problem && q.cost > 0n && (
        <p className="t-small muted">
          Charged at most {usd(q.maxCost)} if the price moves before it lands. Opening a new market adds a small SOL deposit for
          its account.
        </p>
      )}
      {lowSol && (
        <p className="t-small">
          This wallet needs devnet SOL for fees:{' '}
          <a className="link" href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>
        </p>
      )}

      <div role="status" aria-live="polite" className="ticket__status">
        {prepError && <p className="ticket__problem">{prepError}</p>}
        {sent.status === 'done' && (
          <p className="t-small">
            {sent.label} landed.{' '}
            <a className="link" href={explorerTx(sent.signature)} target="_blank" rel="noreferrer">
              View transaction
            </a>
          </p>
        )}
        {sent.status === 'failed' && <p className="ticket__problem">{sent.message}</p>}
      </div>
    </aside>
  );
}
