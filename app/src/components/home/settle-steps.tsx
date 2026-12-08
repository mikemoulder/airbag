// steps (sections-library.md) on the page's one surface band: how a touch is settled, each
// step's result drawn from market 7VSg's real settlement on devnet (Dec 3 2026): the Pyth
// update that proved it, the checks the program ran (programs/airbag/src/pyth.rs), the payout.

import Link from 'next/link';

import { PROOF_TX } from '@/lib/links';

const CHECKS = [
  'Written by Pyth',
  'Signatures verified through Wormhole',
  'The SOL/USD price',
  'Inside the market’s time window',
  'Precise enough to trust',
  'At or below $68.53',
];

function Tick() {
  return (
    <svg className="ui-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3.5 8.4 2.8 2.8 6.2-6.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SettleSteps() {
  return (
    <section className="section ground-surface" id="settlement" aria-labelledby="settle-h" style={{ '--hm': 2 } as React.CSSProperties}>
      <div className="wrap">
        <div className="section-head section-head--split">
          <div>
            <h2 id="settle-h">How a win gets paid</h2>
          </div>
          <Link className="link" href={`/tx/${PROOF_TX}`}>
            See a real payout
          </Link>
        </div>
        <div className="grid steps">
          <article className="card card--row span-4 m-nolift">
            <span className="step-num">1</span>
            <h3>The price comes from Pyth</h3>
            <p>Pyth publishes the SOL price on Solana, signed by the exchanges and trading firms that supply it.</p>
            <div className="panel" role="img" aria-label="The Pyth update: SOL/USD at $68.5068, plus or minus $0.0294, published 16:48:22 UTC">
              <div className="stage stage--fade-b">
                <div className="at-rise to-edge fit steps__piece">
                  <div className="ui ui-panel shot" aria-hidden="true">
                    <div className="ui-head">
                      <span className="ui-title">Price update</span>
                      <span className="ui-spacer" />
                      <span className="ui-chip ui-chip--ink">Full</span>
                    </div>
                    <div className="shot__body">
                      <div className="shot__row">
                        <span className="ui-meta">Feed</span>
                        <b>SOL/USD</b>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">Price</span>
                        <b className="mono">$68.5068</b>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">Confidence</span>
                        <b className="mono">± $0.0294</b>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">Published</span>
                        <b className="mono">16:48:22 UTC</b>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </article>
          <article className="card card--row span-4 m-nolift">
            <span className="step-num">2</span>
            <h3>The program checks it</h3>
            <p>Before anything is paid, Airbag&rsquo;s program checks that the price is genuine, on time, and really hit the level.</p>
            <div className="panel" role="img" aria-label="Six checks the program runs on the update, all passed">
              <div className="stage stage--fade-b">
                <div className="at-rise to-edge fit steps__piece">
                  <div className="ui ui-panel shot" aria-hidden="true">
                    <div className="ui-head">
                      <span className="ui-title">Prove a touch</span>
                      <span className="ui-spacer" />
                      <span className="ui-meta">16,937 CU</span>
                    </div>
                    <ul className="shot__checks">
                      {CHECKS.map((c) => (
                        <li key={c}>
                          <Tick />
                          {c}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </article>
          <article className="card card--row span-4 m-nolift">
            <span className="step-num">3</span>
            <h3>Winners get paid</h3>
            <p>Anyone can send in the proof for a small tip. Thirty seconds later, every winning wallet is paid.</p>
            <div className="panel" role="img" aria-label="$30.00 paid to the Yes holder at 16:49:01 UTC, 39 seconds after Pyth's price">
              <div className="stage stage--fade-b">
                <div className="at-rise to-edge fit steps__piece">
                  <div className="ui ui-panel shot" aria-hidden="true">
                    <div className="ui-head">
                      <span className="ui-title">Payouts</span>
                      <span className="ui-spacer" />
                      <span className="ui-meta">Market 7VSg…</span>
                    </div>
                    <div className="shot__body shot__body--times">
                      <div className="shot__row">
                        <span className="ui-meta">16:48:25</span>
                        <b>Touch proven</b>
                        <span className="ui-chip ui-chip--plain">tip $0.10</span>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">16:48:55</span>
                        <b>Claims open</b>
                      </div>
                      <div className="shot__row shot__row--paid">
                        <span className="ui-meta">16:49:01</span>
                        <b>$30.00 paid</b>
                        <span className="ui-chip ui-chip--ink">Yes</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
