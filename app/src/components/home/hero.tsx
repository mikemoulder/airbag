// The dealt centred hero (assets/layout/hero-centred.html): a pill, the h1 in type alone (no
// inline mark: the centring check measures the text), the lead, two buttons, then one window
// on the lit frame. The window tells one real market's story from devnet, step by step
// (layout.js [data-ly-steps]): market 7VSg, Dec 3 2026, from its events (Bought, TouchProven,
// Claimed). Every figure below is from those transactions.

import Link from 'next/link';

import { MAIN_ACTION, MAIN_ACTION_HREF } from '@/components/site-header';
import { PROOF_TX as STORY_PROOF_TX } from '@/lib/links';

const STORY_MARKET = '7VSgDPajLGsoLhsrogGRWkvs29wEA6ATArB7HdsuvXgm';

const MARKETS = [
  { q: 'SOL falls to $68.53', when: 'by 16:55', st: 'Yes paid $30.00', on: true, tone: 'paid' },
  { q: 'SOL rises to $68.77', when: 'by 16:55', st: 'Yes paid $50.00', tone: 'paid' },
  { q: 'SOL falls to $66.54', when: 'by 16:55', st: 'No paid $40.00', tone: 'no' },
  { q: 'SOL rises to $68.30', when: 'by 18:45', st: 'Not touched', tone: 'no' },
];

export function Hero() {
  return (
    <section className="hero hero--centred" data-enter aria-labelledby="hero-h">
      <div className="wrap">
        <div className="hero-text">
          <div className="hero__c">
            <Link className="pill" href="/activity">
              <img className="ic ic-16" src="/assets/icons/solana.svg" alt="" width={18} height={16} />
              <span>Live on Solana devnet</span>
              <span className="muted">See recent trades</span>
            </Link>
            <h1 id="hero-h">Trade Yes or No on the SOL price</h1>
            <p className="hero__lead">
              Pick a price and a deadline, from 15 minutes to 7 days. If SOL gets there in time, each Yes share pays $1, sent to
              your wallet automatically, usually within a minute.
            </p>
            <div className="btn-row">
              <Link className="btn btn--primary" href={MAIN_ACTION_HREF}>
                {MAIN_ACTION}
              </Link>
              <Link className="btn btn--secondary" href="/protect">
                Protect a Phoenix trade
              </Link>
            </div>
          </div>
          <div
            className="hero__window"
            data-fx="grain-gradient"
            data-fx-seed="16320"
            data-fx-params='{"grainMotion":0}'
            role="img"
            aria-label="A devnet market: 30 Yes on SOL falling to $68.53 bought for $22.85; Pyth published $68.51 at 16:48:22 and $30.00 was paid 39 seconds later"
          >
            <div className="ly-piece ui ui-panel herowin" aria-hidden="true">
              <div className="ui-head">
                <span className="ui-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="ui-title">Airbag</span>
                <span className="ui-meta">Markets, 3 Dec</span>
                <span className="ui-spacer" />
                <span className="ui-meta">SOL/USD on Pyth</span>
              </div>
              <div className="herowin__body">
                <div className="herowin__list">
                  {MARKETS.map((m) => (
                    <div className={`herowin__row${m.on ? ' is-on' : ''}`} key={m.q}>
                      <b>{m.q}</b>
                      <span className="ui-meta">{m.when}</span>
                      <span className={`ui-chip${m.tone === 'paid' ? ' ui-chip--ink' : ''}`}>{m.st}</span>
                    </div>
                  ))}
                </div>
                <div className="herowin__thread" data-ly-steps="900">
                  <div className="herowin__msg herowin__msg--me">
                    Bought 30 Yes for $22.85, 76¢ each
                    <small>16:41:40 · SOL at $68.63</small>
                  </div>
                  <div className="herowin__tool" data-step>
                    Pyth SOL/USD $68.5068, published 16:48:22
                  </div>
                  <div className="herowin__msg herowin__msg--paid" data-step>
                    Touched. $30.00 paid at 16:49:01, 39 s after the price.
                    <small>
                      Proof {STORY_PROOF_TX.slice(0, 4)}…, market {STORY_MARKET.slice(0, 4)}…
                    </small>
                  </div>
                  <div className="herowin__acts" data-step>
                    <span className="ui-btn ui-btn--ghost">See the receipt</span>
                    <span className="ui-btn">Buy again</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
