import type { Metadata } from 'next';
import Link from 'next/link';
import { type Address, isSignature } from '@solana/kit';

import {
  type DecodedEvent,
  Direction,
  PYTH_RECEIVER,
  SOL_USD_FEED_HEX,
  Side,
  fetchMaybeMarket,
  math,
  priceToNumber,
} from '@airbag/client';

import { transactionEvents } from '@/lib/activity-server';
import { price, short, usd } from '@/lib/format';
import { explorerAddress, explorerTx } from '@/lib/links';
import { serverRpc } from '@/lib/server-rpc';

export const metadata: Metadata = {
  title: 'Receipt: what an Airbag transaction proved and paid',
  description: 'One transaction, decoded from the Airbag program’s own events, with the Pyth price behind it.',
};

const HEADLINE: Record<DecodedEvent['name'], string> = {
  Bought: 'Bought',
  MarketCreated: 'Market opened',
  TouchProven: 'Touch proven',
  TouchCorrected: 'Earlier touch proven',
  ResolvedNo: 'Ended untouched',
  Claimed: 'Paid out',
  LiquidityAdded: 'Added to the pool',
  LiquidityRemoved: 'Taken out of the pool',
  VolatilitySet: 'Volatility set',
  PoolStateChanged: 'Pool state changed',
  PoolInitialized: 'Pool created',
};

type MarketView = { level: bigint; direction: Direction; deadline: bigint } | null;

const utc = (unix: bigint | number) => new Date(Number(unix) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

async function marketOf(address: Address, events: DecodedEvent[]): Promise<MarketView> {
  const created = events.find((e) => e.name === 'MarketCreated' && e.data.market === address);
  if (created && created.name === 'MarketCreated') return created.data;
  const m = await fetchMaybeMarket(serverRpc, address);
  return m.exists ? m.data : null;
}

function marketText(m: MarketView, address: string) {
  if (!m) return `market ${short(address)}`;
  return `SOL ${m.direction === Direction.Up ? 'rises to' : 'falls to'} ${price(m.level)} by ${utc(m.deadline)}`;
}

export default async function ReceiptPage({ params }: { params: Promise<{ sig: string }> }) {
  const { sig } = await params;
  if (!isSignature(sig)) {
    return <Shell title="Not a transaction signature" lead="Check the link: a signature is 87 or 88 base58 characters." />;
  }
  const got = await transactionEvents(sig).catch(() => null);
  if (!got) {
    return <Shell title="Transaction not found yet" lead="Devnet may not have confirmed it yet. Reload in a few seconds." />;
  }
  const { tx, events } = got;
  const blockTime = tx.blockTime === null ? null : Number(tx.blockTime);
  const markets = new Map<string, MarketView>();
  for (const e of events) {
    const m = 'market' in e.data ? (e.data.market as Address) : null;
    if (m && !markets.has(m)) markets.set(m, await marketOf(m, events));
  }

  return (
    <main id="top">
      <section className="section app-section" aria-labelledby="receipt-h">
        <div className="wrap">
          <p className="t-label muted">Receipt</p>
          <h1 id="receipt-h" className="page-title receipt__title">
            {events.length === 0 ? 'No Airbag events in this transaction' : [...new Set(events.map((e) => HEADLINE[e.name]))].join(', then ')}
          </h1>
          <dl className="receipt__facts">
            <div><dt>Signature</dt><dd className="mono"><a className="link" href={explorerTx(sig)} target="_blank" rel="noreferrer">{short(sig)}</a></dd></div>
            <div><dt>Landed</dt><dd>{blockTime ? utc(blockTime) : 'unknown'}</dd></div>
            <div><dt>Slot</dt><dd className="mono">{String(tx.slot)}</dd></div>
            <div><dt>Compute</dt><dd className="mono">{tx.meta?.computeUnitsConsumed !== undefined ? `${Number(tx.meta.computeUnitsConsumed).toLocaleString('en-US')} CU` : 'n/a'}</dd></div>
            <div><dt>Format</dt><dd>{tx.version === 'legacy' ? 'legacy' : `v${tx.version}`} transaction</dd></div>
          </dl>

          <ol className="receipt__events">
            {events.map((e, i) => (
              <li key={i} className="receipt__event">
                <EventBlock e={e} markets={markets} blockTime={blockTime} />
              </li>
            ))}
          </ol>
          <p className="t-small muted receipt__note">
            Events are read from the program&rsquo;s self-calls in this transaction, which only its event authority can sign, so
            no other program can forge one.
          </p>
        </div>
      </section>
    </main>
  );
}

function EventBlock({ e, markets, blockTime }: { e: DecodedEvent; markets: Map<string, MarketView>; blockTime: number | null }) {
  switch (e.name) {
    case 'TouchProven': {
      const d = e.data;
      const m = markets.get(d.market) ?? null;
      const lag = blockTime === null ? null : blockTime - Number(d.publishTime);
      return (
        <>
          <h2 className="receipt__h">Touch proven: {marketText(m, d.market)}</h2>
          <p className="t-body">
            Pyth&rsquo;s signed price showed SOL at <strong className="mono">${priceToNumber(d.price, d.exponent).toFixed(4)}</strong>
            {' '}(&plusmn;${priceToNumber(d.conf, d.exponent).toFixed(4)}) at {utc(d.publishTime)}
            {m ? `, ${m.direction === Direction.Up ? 'at or above' : 'at or below'} ${price(m.level)}` : ''}.
            {lag !== null ? ` The proof landed ${lag} s after Pyth published it.` : ''}
          </p>
          <h3 className="receipt__sub">What the program checked before paying</h3>
          <ul className="receipt__checks">
            <li>The price account <a className="link mono" href={explorerAddress(d.priceAccount)} target="_blank" rel="noreferrer">{short(d.priceAccount)}</a> is owned by Pyth&rsquo;s receiver program ({short(PYTH_RECEIVER)}) and is a PriceUpdateV2.</li>
            <li>Its verification level is Full: Wormhole checked a quorum of guardian signatures on the update, not just some of them.</li>
            <li>Its feed is SOL/USD ({SOL_USD_FEED_HEX.slice(0, 8)}&hellip;) with exponent {d.exponent}, the market&rsquo;s own feed.</li>
            <li>It was published inside the market&rsquo;s window: no earlier than the market opened, no later than its deadline.</li>
            <li>Its confidence band is within the pool&rsquo;s limit, and the price is past the level.</li>
          </ul>
          <p className="t-small muted">Proven by {short(d.prover)}, paid a {usd(d.tip)} tip. Event #{String(d.seq)}.</p>
        </>
      );
    }
    case 'TouchCorrected': {
      const d = e.data;
      return (
        <>
          <h2 className="receipt__h">Earlier touch proven: {marketText(markets.get(d.market) ?? null, d.market)}</h2>
          <p className="t-body">A Pyth price published at {utc(d.publishTime)} replaced the proof from {utc(d.replacedTouchTime)}. The earliest proven touch always wins.</p>
        </>
      );
    }
    case 'Claimed': {
      const d = e.data;
      return (
        <>
          <h2 className="receipt__h">{d.paid > 0n ? `Paid ${usd(d.paid)}` : 'Position closed'}{d.refunded > 0n ? `, refunded ${usd(d.refunded)}` : ''}</h2>
          <p className="t-body">To {short(d.holder)} for {marketText(markets.get(d.market) ?? null, d.market)}. Sent by {short(d.claimedBy)}: anyone may push a payout; the USDC always goes to the holder.</p>
        </>
      );
    }
    case 'ResolvedNo': {
      const d = e.data;
      return (
        <>
          <h2 className="receipt__h">Ended untouched: No wins</h2>
          <p className="t-body">{marketText(markets.get(d.market) ?? null, d.market)}. Resolved at {utc(d.resolvedAt)}, after the deadline and its grace period for late proofs. Settled by {short(d.settler)}, tip {usd(d.tip)}.</p>
        </>
      );
    }
    case 'Bought': {
      const d = e.data;
      return (
        <>
          <h2 className="receipt__h">Bought {d.side === Side.Yes ? 'Yes' : 'No'}: {marketText(markets.get(d.market) ?? null, d.market)}</h2>
          <p className="t-body">
            {usd(d.shares)} of payout for {usd(d.cost)} ({(math.toNumber(d.unitPrice) * 100).toFixed(2)}&cent; per $1), at a{' '}
            {(math.toNumber(d.probability) * 100).toFixed(2)}% touch probability with SOL at {price(d.spot, -8, 4)} (Pyth, {utc(d.spotTime)}).
            {d.busy ? ' A busy level: the pool already covered a lot here.' : ''}
          </p>
        </>
      );
    }
    case 'MarketCreated': {
      const d = e.data;
      return (
        <>
          <h2 className="receipt__h">Market opened</h2>
          <p className="t-body">{marketText(d, d.market)}, with SOL at {price(d.priceAtOpen, -8, 4)}. Opened by {short(d.creator)}.</p>
          <p className="t-small"><Link className="link" href={`/market/${d.market}`}>Open the market</Link></p>
        </>
      );
    }
    case 'LiquidityAdded':
    case 'LiquidityRemoved':
      return (
        <>
          <h2 className="receipt__h">{e.name === 'LiquidityAdded' ? 'Added to the pool' : 'Taken out of the pool'}: {usd(e.data.amount)}</h2>
          <p className="t-body">By {short(e.data.provider)}. Pool value before: {usd(e.data.navBefore)}.</p>
        </>
      );
    case 'VolatilitySet':
      return <h2 className="receipt__h">Volatility set to {(e.data.sigmaBps / 100).toFixed(1)}% by {short(e.data.setBy)}</h2>;
    default:
      return <h2 className="receipt__h">{e.name}</h2>;
  }
}

function Shell({ title, lead }: { title: string; lead: string }) {
  return (
    <main id="top">
      <section className="section app-section">
        <div className="wrap">
          <h1 className="page-title">{title}</h1>
          <p className="t-lead page-lead">{lead}</p>
        </div>
      </section>
    </main>
  );
}
