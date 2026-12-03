'use client';

import { useState } from 'react';
import Link from 'next/link';
import { type Address, type Instruction, type TransactionSigner, isAddress } from '@solana/kit';

import {
  Direction,
  type Market,
  PYTH_SOL_USD_DEVNET,
  Side,
  canResolveNo,
  claimInstructions,
  claimsOpenAt,
  quoteBuy,
  settleNoInstructions,
  settleTouchInstructions,
  touchRejection,
} from '@airbag/client';

import { ActivityFeed } from '@/components/activity/feed';
import { BuyAction } from '@/components/buy-action';
import { CONNECT_EVENT } from '@/components/wallet-button';
import { useAccountState } from '@/hooks/use-account';
import { useActivity } from '@/hooks/use-activity';
import { type Board, chainNow, useBoard, useNowSeconds, usePythStream } from '@/hooks/use-board';
import { SLIPPAGE_BPS, problemText, useBuy } from '@/hooks/use-buy';
import { useSend } from '@/hooks/use-send';
import { cents, move, parseUsd, pct, price, short, until, usd, when } from '@/lib/format';
import { explorerAddress } from '@/lib/links';

import { useMarket } from './use-market';

const clock = (secs: bigint | number) => {
  const s = Math.max(0, Math.ceil(Number(secs)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const utcTime = (unix: bigint | number) => `${new Date(Number(unix) * 1000).toISOString().slice(11, 19)} UTC`;

/** Where a market is in its life, at chain time `now`, by the program's own rules. */
type Phase =
  | { kind: 'open' }
  | { kind: 'late'; resolvableAt: bigint }
  | { kind: 'resolvable' }
  | { kind: 'challenge'; claimsAt: bigint }
  | { kind: 'paying-yes' }
  | { kind: 'paying-no' };

function phaseOf(m: Market, now: bigint, graceSecs: number, challengeSecs: number): Phase {
  const st = m.status;
  if (st.__kind === 'Open') {
    if (now <= m.deadline) return { kind: 'open' };
    return canResolveNo(m, now, graceSecs) ? { kind: 'resolvable' } : { kind: 'late', resolvableAt: m.deadline + BigInt(graceSecs) + 1n };
  }
  const at = claimsOpenAt(st, challengeSecs) ?? 0n;
  if (st.__kind === 'ResolvedYes') return now < at ? { kind: 'challenge', claimsAt: at } : { kind: 'paying-yes' };
  return { kind: 'paying-no' };
}

function statusText(phase: Phase, m: Market, now: bigint): string {
  const settled = m.positions === 0 ? 'paid out' : 'paying out';
  switch (phase.kind) {
    case 'open':
      return `Open · ends ${until(m.deadline - now)}`;
    case 'late':
      return `Deadline passed · late proofs for ${clock(phase.resolvableAt - now)}`;
    case 'resolvable':
      return 'Ended untouched · ready to resolve No';
    case 'challenge':
      return `Touched · payouts in ${clock(phase.claimsAt - now)}`;
    case 'paying-yes':
      return `Touched · Yes ${settled}`;
    case 'paying-no':
      return `Ended untouched · No ${settled}`;
  }
}

export function MarketView({ id }: { id: string }) {
  usePythStream();
  const { data: board } = useBoard();
  const nowSeconds = useNowSeconds();
  const { data: read, error } = useMarket(id);

  if (!isAddress(id)) return <Notice title="Not a market address" text="Check the link: an address is 32 to 44 base58 characters." />;
  if (!read || !board) {
    return <p className="t-body muted">{error ? 'Devnet is not answering; retrying.' : 'Reading the market from devnet.'}</p>;
  }
  if (read.kind === 'missing') {
    return <Notice title="No market at this address yet" text="A market's account opens with its first buy, so this one may not exist yet." />;
  }
  if (read.kind === 'not-a-market') {
    return <Notice title="Not an Airbag market" text="This address belongs to another program, or is another kind of account." />;
  }
  const m = read.market;
  if (m.pool !== board.addrs.pool) return <Notice title="Another pool's market" text="This market belongs to a different Airbag pool." />;

  const now = chainNow(board, nowSeconds);
  const params = board.trade.pool.params;
  const phase = phaseOf(m, now, params.settleGraceSecs, params.challengeSecs);
  const up = m.direction === Direction.Up;

  return (
    <div className="market">
      <header className="market__head">
        <p className="t-label muted">
          Market{' '}
          <a className="link mono" href={explorerAddress(id)} target="_blank" rel="noreferrer">
            {short(id)}
          </a>
        </p>
        <h1 className="page-title market__q">
          Will SOL {up ? 'rise' : 'fall'} to {price(m.level)} by {when(m.deadline, nowSeconds)}?
        </h1>
        <p className={`phase phase--${phase.kind}`}>{statusText(phase, m, now)}</p>
      </header>

      <div className="market__grid">
        <div className="market__main">
          <StatePanel id={id} m={m} board={board} now={now} phase={phase} />
          <Book m={m} nowSeconds={nowSeconds} />
        </div>
        <aside className="market__side">
          {phase.kind === 'open' && <BuyBox m={m} board={board} now={now} />}
          <MyPosition id={id as Address} m={m} board={board} phase={phase} />
        </aside>
      </div>

      <section className="market__history" aria-labelledby="history-h">
        <h2 id="history-h" className="market__h2">
          History
        </h2>
        <ActivityFeed market={id} limit={100} />
      </section>
    </div>
  );
}

function StatePanel({ id, m, board, now, phase }: { id: string; m: Market; board: Board; now: bigint; phase: Phase }) {
  const { data: history } = useActivity(id);
  const params = board.trade.pool.params;
  const spot = board.trade.price.price;
  const up = m.direction === Direction.Up;
  const level = price(m.level);
  const keeper = board.trade.pool.riskAuthority;
  const tip = `up to ${usd(params.settleTip)}`;

  if (phase.kind === 'open') {
    const key = { level: m.level, deadline: m.deadline, direction: m.direction };
    const state = { ...board.trade, chainTime: now, market: m };
    const yes = quoteBuy(state, key, Side.Yes, params.minOrder, SLIPPAGE_BPS);
    const no = quoteBuy(state, key, Side.No, params.minOrder, SLIPPAGE_BPS);
    const provable = touchRejection(m, board.trade.price, board.trade.asset.exponent, params.maxConfBps) === null;
    return (
      <div className="state">
        <dl className="state__nums">
          <div>
            <dt>SOL now, on Pyth</dt>
            <dd className="mono">{price(spot, -8, 4)}</dd>
          </div>
          <div>
            <dt>Move needed</dt>
            <dd className="mono">{move(m.level, spot)}</dd>
          </div>
          <div>
            <dt>Chance of a touch</dt>
            <dd className="mono">{yes.probability > 0n ? pct(yes.probability) : 'n/a'}</dd>
          </div>
          <div>
            <dt>Yes · No, per $1</dt>
            <dd className="mono">
              {yes.unitPrice > 0n ? cents(yes.unitPrice) : 'n/a'} · {no.unitPrice > 0n ? cents(no.unitPrice) : 'n/a'}
            </dd>
          </div>
        </dl>
        {provable && (
          <div className="callout">
            <p className="t-body">
              Pyth&rsquo;s latest signed price, {price(board.trade.price.price, -8, 4)} at {utcTime(board.trade.price.publishTime)}, is{' '}
              {up ? 'at or above' : 'at or below'} {level}. The keeper proves it within seconds; anyone can, for a tip of {tip}.
            </p>
            <ActionButton
              label="Prove the touch now"
              doneText="Touch proven."
              build={(signer) => settleTouchInstructions({ settler: signer, addrs: board.addrs, market: id as Address, priceAccount: PYTH_SOL_USD_DEVNET })}
            />
          </div>
        )}
        <p className="t-small muted">
          Settles the moment a verified Pyth price {up ? 'at or above' : 'at or below'} {level}, published between{' '}
          {utcTime(m.openedAt)} and the deadline, is proven on chain. The keeper watches every Pyth update.
        </p>
      </div>
    );
  }

  if (phase.kind === 'late' || phase.kind === 'resolvable') {
    return (
      <div className="state">
        <p className="t-body">
          SOL did not reach {level} by the deadline, {utcTime(m.deadline)}, as far as anyone has proven.{' '}
          {phase.kind === 'late'
            ? `A Pyth price published before the deadline can still be proven for ${clock(phase.resolvableAt - now)}. After that anyone can resolve the market as No.`
            : `The grace period for late proofs is over, so anyone can resolve it as No now and earn a tip of ${tip}.`}
        </p>
        {phase.kind === 'resolvable' && (
          <ActionButton
            label="Resolve as No"
            doneText="Resolved as No."
            build={(signer) => settleNoInstructions({ settler: signer, addrs: board.addrs, market: id as Address })}
          />
        )}
      </div>
    );
  }

  const st = m.status;
  if (st.__kind === 'ResolvedYes') {
    const proof = history?.find((it) => it.event.name === 'TouchProven' || it.event.name === 'TouchCorrected');
    return (
      <div className="state">
        <dl className="state__nums">
          <div>
            <dt>Pyth price that proved it</dt>
            <dd className="mono">{price(st.price, -8, 4)}</dd>
          </div>
          <div>
            <dt>Confidence</dt>
            <dd className="mono">&plusmn;{price(st.conf, -8, 4)}</dd>
          </div>
          <div>
            <dt>Published</dt>
            <dd className="mono">{utcTime(st.touchTime)}</dd>
          </div>
          <div>
            <dt>Proven</dt>
            <dd className="mono">{Number(st.resolvedAt - st.touchTime)} s later</dd>
          </div>
        </dl>
        <p className="t-body">
          Proven by {st.prover === keeper ? 'the keeper' : short(st.prover)}.{' '}
          {phase.kind === 'challenge' ? (
            <>
              Payouts open in <strong className="mono">{clock(phase.claimsAt - now)}</strong>. Until then anyone can replace this
              proof with an earlier verified touch: the earliest touch wins, so a later one can never be picked.
            </>
          ) : (
            <>Yes pays $1 per share. The keeper pushes every payout; a holder can also claim their own.</>
          )}
        </p>
        {proof && (
          <p className="t-small">
            <Link className="link" href={`/tx/${proof.signature}`}>
              Receipt of the proof
            </Link>
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="state">
      <p className="t-body">
        SOL never reached {level} before {utcTime(m.deadline)}. Resolved as No at {st.__kind === 'ResolvedNo' ? utcTime(st.resolvedAt) : ''}
        . No pays $1 per share; the keeper pushes every payout.
      </p>
    </div>
  );
}

function Book({ m, nowSeconds }: { m: Market; nowSeconds: number }) {
  return (
    <dl className="book">
      <div>
        <dt>Yes outstanding</dt>
        <dd className="mono">{usd(m.yesShares)}</dd>
        <dd className="t-small muted">paid if touched</dd>
      </div>
      <div>
        <dt>No outstanding</dt>
        <dd className="mono">{usd(m.noShares)}</dd>
        <dd className="t-small muted">paid if not</dd>
      </div>
      <div>
        <dt>Premiums paid in</dt>
        <dd className="mono">{usd(m.yesPremiums + m.noPremiums)}</dd>
      </div>
      <div>
        <dt>Held back by the pool</dt>
        <dd className="mono">{usd(m.reserved)}</dd>
        <dd className="t-small muted">its worst case here, kept until settled</dd>
      </div>
      <div>
        <dt>Open positions</dt>
        <dd className="mono">{m.positions}</dd>
      </div>
      <div>
        <dt>Opened</dt>
        <dd className="mono">{when(m.openedAt, nowSeconds)}</dd>
        <dd className="t-small muted">by {short(m.creator)}</dd>
      </div>
    </dl>
  );
}

function BuyBox({ m, board, now }: { m: Market; board: Board; now: bigint }) {
  const [side, setSide] = useState<Side>(Side.Yes);
  const [payoutText, setPayoutText] = useState('100');
  const buying = useBuy();
  const key = { level: m.level, deadline: m.deadline, direction: m.direction };
  const state = { ...board.trade, chainTime: now, market: m };
  const shares = parseUsd(payoutText);
  const q = shares && shares > 0n ? quoteBuy(state, key, side, shares, SLIPPAGE_BPS) : null;
  const yes = side === Side.Yes;
  const pick = (s: Side) => {
    buying.reset();
    setSide(s);
  };

  return (
    <div className="ticket">
      <h2 className="ticket__title">Trade this market</h2>
      <div className="seg" role="group" aria-label="Side">
        <button type="button" aria-pressed={yes} onClick={() => pick(Side.Yes)}>
          Yes, it touches
        </button>
        <button type="button" aria-pressed={!yes} onClick={() => pick(Side.No)}>
          No, it never does
        </button>
      </div>
      <div className="ticket__fields ticket__fields--one">
        <div className="field">
          <label htmlFor="m-payout">Payout if right, in USDC</label>
          <input id="m-payout" inputMode="decimal" value={payoutText} onChange={(e) => setPayoutText(e.target.value)} />
        </div>
      </div>
      {q && (
        <dl className="ticket__quote">
          <div>
            <dt>Price per $1</dt>
            <dd className="mono">{q.unitPrice > 0n ? cents(q.unitPrice) : 'n/a'}</dd>
          </div>
          <div>
            <dt>You pay</dt>
            <dd className="mono ticket__cost">{q.cost > 0n ? usd(q.cost) : 'n/a'}</dd>
          </div>
        </dl>
      )}
      {q?.problem && <p className="ticket__problem">{problemText(q.problem, board.trade.pool.params.minOrder)}</p>}
      <BuyAction
        q={q}
        buying={buying}
        label={`Buy ${yes ? 'Yes' : 'No'}`}
        opensMarket={false}
        onBuy={() => {
          if (shares && q && !q.problem) void buying.buy(board.addrs, key, side, shares, `Buy ${yes ? 'Yes' : 'No'}`);
        }}
      />
    </div>
  );
}

function MyPosition({ id, m, board, phase }: { id: Address; m: Market; board: Board; phase: Phase }) {
  const account = useAccountState();
  const mine = account.data?.positions.find((p) => p.data.market === id);
  if (!mine) return null;
  const p = mine.data;
  const paid = phase.kind === 'paying-yes' ? p.yesShares : phase.kind === 'paying-no' ? p.noShares : null;
  const claimable = phase.kind === 'paying-yes' || phase.kind === 'paying-no';
  return (
    <div className="ticket mine-card">
      <h2 className="ticket__title">Your position</h2>
      <dl className="ticket__quote">
        <div>
          <dt>Yes</dt>
          <dd className="mono">{usd(p.yesShares)}</dd>
        </div>
        <div>
          <dt>No</dt>
          <dd className="mono">{usd(p.noShares)}</dd>
        </div>
      </dl>
      {m.status.__kind === 'Open' ? (
        <p className="t-small muted">Pays {usd(p.yesShares)} if SOL touches {price(m.level)} in time, {usd(p.noShares)} if it never does.</p>
      ) : (
        <p className="t-body">
          {paid !== null && paid > 0n ? `Pays ${usd(paid)}.` : 'This side did not win.'}{' '}
          {claimable ? 'The keeper pushes it to your wallet; you can also claim it now.' : 'Claims open after the challenge window.'}
        </p>
      )}
      {claimable && (
        <ActionButton
          label="Claim now"
          doneText="Claimed."
          build={(signer) => claimInstructions({ claimer: signer, addrs: board.addrs, market: id, position: mine.address as Address, holder: signer.address })}
        />
      )}
    </div>
  );
}

/** A permissionless program call: settle a touch, resolve No, or claim. */
function ActionButton({ label, doneText, build }: { label: string; doneText: string; build: (signer: TransactionSigner) => Promise<Instruction[]> }) {
  const { state, send, connected } = useSend();
  const [prepError, setPrepError] = useState<string | null>(null);
  const run = async () => {
    if (!connected?.signer) return;
    setPrepError(null);
    try {
      await send(label, await build(connected.signer));
    } catch (error) {
      setPrepError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <div className="action">
      {connected ? (
        <button type="button" className="btn btn--primary" onClick={() => void run()} disabled={state.status === 'pending'}>
          {state.status === 'pending' ? 'Confirm in your wallet' : label}
        </button>
      ) : (
        <button type="button" className="btn btn--secondary" onClick={() => window.dispatchEvent(new Event(CONNECT_EVENT))}>
          Connect a wallet to {label.charAt(0).toLowerCase() + label.slice(1)}
        </button>
      )}
      <div role="status" aria-live="polite" className="ticket__status">
        {prepError && <p className="ticket__problem">{prepError}</p>}
        {state.status === 'done' && (
          <p className="t-small">
            {doneText}{' '}
            <Link className="link" href={`/tx/${state.signature}`}>
              See the receipt
            </Link>
          </p>
        )}
        {state.status === 'failed' && <p className="ticket__problem">{state.message}</p>}
      </div>
    </div>
  );
}

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <div className="market">
      <h1 className="page-title">{title}</h1>
      <p className="t-lead page-lead">{text}</p>
      <p>
        <Link className="link" href="/">
          Back to Markets
        </Link>
      </p>
    </div>
  );
}
