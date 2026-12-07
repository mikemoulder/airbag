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
  premiumBudget,
  claimInstructions,
  claimsOpenAt,
  quoteBuy,
  settleNoInstructions,
  settleTouchInstructions,
  touchRejection,
} from '@airbag/client';

import { ActivityFeed } from '@/components/activity/feed';
import { BuyAction } from '@/components/buy-action';
import { sharesFor } from '@/components/board/ticket';
import { FEE_BPS } from '@/lib/fee';
import { PriceChart } from '@/components/price-chart';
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
/**
 * The span a finished market's chart shows: its own life, from opening to the touch (Yes) or
 * the deadline (No, or not yet resolved), with a margin either side. An open market charts
 * live instead.
 */
function chartWindow(m: Market, phase: Phase): { from: number; to: number } | undefined {
  if (phase.kind === 'open') return undefined;
  const from = Number(m.openedAt);
  const end = m.status.__kind === 'ResolvedYes' ? Number(m.status.touchTime) : Number(m.deadline);
  const pad = Math.max(600, Math.round((end - from) * 0.15));
  return { from: from - pad, to: end + pad };
}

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
    return <Notice title="Reading the market" text={error ? 'Devnet is not answering; retrying.' : 'Reading the market from devnet.'} />;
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

  // The heading row (the question, its phase and the account), then the board's window: the
  // live state and the book on the left; trading, your position and the history on the right.
  return (
    <>
      <div className="grid">
        <h1 className="span-5 page-title market__q">
          Will SOL {up ? 'rise' : 'fall'} to {price(m.level)} by {when(m.deadline, nowSeconds)}?
        </h1>
        <div className="span-6 start-7 chapter-text">
          <p className={`phase phase--${phase.kind}`}>{statusText(phase, m, now)}</p>
          <p className="t-lead muted">
            Yes wins if SOL {up ? 'reaches' : 'drops to'} {price(m.level)} at any moment before the deadline, going by Pyth&rsquo;s
            price. If it never does, No wins. Each winning share pays $1.
          </p>
          <a className="link" href={explorerAddress(id)} target="_blank" rel="noreferrer">
            See market {short(id)} on the explorer
          </a>
        </div>
      </div>
      <div className="ui app market-app fill">
        <AppBar id={id} />
        <div className="app__pane app__pane--list">
          <section className="ticket" aria-labelledby="state-h">
            <div className="ticket__head">
              <p id="state-h" className="ticket__title">
                {phase.kind === 'open'
                  ? 'Where SOL is now'
                  : phase.kind === 'late' || phase.kind === 'resolvable'
                    ? 'Deadline passed'
                    : m.status.__kind === 'ResolvedYes'
                      ? 'SOL got there: Yes won'
                      : 'SOL never got there: No won'}
              </p>
              <span className="ui-meta">Checked on chain by the program</span>
            </div>
            <PriceChart
              range={m.deadline - m.openedAt <= 5n * 3_600n ? '5h' : m.deadline - m.openedAt <= 86_400n ? '1d' : '12d'}
              window={chartWindow(m, phase)}
              proof={
                m.status.__kind === 'ResolvedYes'
                  ? {
                      time: Number(m.status.touchTime),
                      price: Number(m.status.price) / 1e8,
                      label: `Pyth ${price(m.status.price, -8, 2)}`,
                      tone: 'yes',
                      below: !up,
                    }
                  : undefined
              }
              live={{ price: Number(board.trade.price.price) / 1e8, time: Number(board.trade.price.publishTime) }}
              lines={[{ price: Number(m.level) / 1e8, label: up ? 'Yes if SOL reaches' : 'Yes if SOL drops to', tone: 'yes' }]}
              height={190}
              label={`SOL price chart with this market's level, ${price(m.level)}`}
            />
            <StatePanel id={id} m={m} board={board} now={now} phase={phase} />
            <Book m={m} nowSeconds={nowSeconds} />
          </section>
        </div>
        <div className="app__pane app__pane--open">
          {phase.kind === 'open' && <BuyBox m={m} board={board} now={now} />}
          <MyPosition id={id as Address} m={m} board={board} phase={phase} />
          <section className="ticket market-history" aria-labelledby="history-h">
            <div className="ticket__head">
              <p id="history-h" className="ticket__title">
                History
              </p>
              <span className="ui-meta">Every event the program emitted for this market</span>
            </div>
            <ActivityFeed market={id} limit={100} />
          </section>
        </div>
      </div>
    </>
  );
}

function AppBar({ id }: { id?: string }) {
  return (
    <div className="app__bar">
      <span className="ui-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ui-title">Airbag</span>
      <span className="ui-meta">{id ? `Market ${short(id)}` : 'Market'}</span>
      <span className="ui-spacer" />
      <span className="ui-meta">Read live from devnet</span>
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
            <dt>Chance</dt>
            <dd className="mono">{pct(yes.probability)}</dd>
          </div>
          <div>
            <dt>Yes · No price</dt>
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
            <dt>Pyth price that hit the level</dt>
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
            <>Each Yes share pays $1. Payouts are sent to every winner automatically; you can also claim yours yourself.</>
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
        <dt>Yes shares sold</dt>
        <dd className="mono">{usd(m.yesShares)}</dd>
      </div>
      <div>
        <dt>No shares sold</dt>
        <dd className="mono">{usd(m.noShares)}</dd>
      </div>
      <div>
        <dt>Paid in by traders</dt>
        <dd className="mono">{usd(m.yesPremiums + m.noPremiums)}</dd>
      </div>
      <div>
        <dt>Locked for payouts</dt>
        <dd className="mono">{usd(m.reserved)}</dd>
      </div>
      <div>
        <dt>Open positions</dt>
        <dd className="mono">{m.positions}</dd>
      </div>
      <div>
        <dt>Opened, by {short(m.creator)}</dt>
        <dd className="mono">{when(m.openedAt, nowSeconds)}</dd>
      </div>
    </dl>
  );
}

function BuyBox({ m, board, now }: { m: Market; board: Board; now: bigint }) {
  const [side, setSide] = useState<Side>(Side.Yes);
  const [amountText, setAmountText] = useState('25');
  const buying = useBuy();
  const key = { level: m.level, deadline: m.deadline, direction: m.direction };
  const state = { ...board.trade, chainTime: now, market: m };
  const quote = (s: Side) => (n: bigint) => quoteBuy(state, key, s, n, SLIPPAGE_BPS);
  const amount = parseUsd(amountText);
  const sized = amount ? sharesFor(premiumBudget(amount, FEE_BPS), quote(side)) : null;
  const shares = sized?.shares ?? null;
  const q = sized?.q ?? null;
  const yes = side === Side.Yes;
  const yesPrice = quote(Side.Yes)(1_000_000n).unitPrice;
  const noPrice = quote(Side.No)(1_000_000n).unitPrice;
  const pick = (s: Side) => {
    buying.reset();
    setSide(s);
  };

  return (
    <section className="ticket" aria-labelledby="trade-h">
      <p id="trade-h" className="ticket__title">
        Trade this market
      </p>
      <div className="seg seg--sides" role="group" aria-label="Side">
        <button type="button" className="side side--yes" aria-pressed={yes} onClick={() => pick(Side.Yes)}>
          Yes <span className="mono">{yesPrice > 0n ? cents(yesPrice) : 'n/a'}</span>
        </button>
        <button type="button" className="side side--no" aria-pressed={!yes} onClick={() => pick(Side.No)}>
          No <span className="mono">{cents(noPrice)}</span>
        </button>
      </div>
      <div className="field">
        <label htmlFor="m-amount">Amount</label>
        <div className="money">
          <span className="money__sign">$</span>
          <input id="m-amount" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </div>
      </div>
      <div className="win">
        <span className="win__label">To win</span>
        <b className="win__amount mono">{shares ? usd(shares) : '$0.00'}</b>
      </div>
      {sized?.capped && q && (
        <p className="ticket__note">
          This market can pay out at most {usd(shares ?? 0n)} right now, so your order is {usd(q.cost)} instead.
        </p>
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
    </section>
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
    <section className="ticket mine-card" aria-labelledby="my-position-h">
      <p id="my-position-h" className="ticket__title">
        Your position
      </p>
      <dl className="ticket__terms">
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
          {claimable ? 'It is being sent to your wallet automatically, or you can claim it now.' : 'Payouts start 30 seconds after the proof.'}
        </p>
      )}
      {claimable && (
        <ActionButton
          label="Claim now"
          doneText="Claimed."
          build={(signer) => claimInstructions({ claimer: signer, addrs: board.addrs, market: id, position: mine.address as Address, holder: signer.address })}
        />
      )}
    </section>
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
          {label} with a Solana wallet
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
    <>
      <div className="grid">
        <h1 className="span-5 page-title market__q">{title}</h1>
        <div className="span-6 start-7 chapter-text">
          <p className="t-lead muted">{text}</p>
          <Link className="link" href="/#board">
            See the board
          </Link>
        </div>
      </div>
      <div className="ui app app--single market-app fill">
        <AppBar />
        <div className="app__wait">
          <p className="muted">{text}</p>
        </div>
      </div>
    </>
  );
}
