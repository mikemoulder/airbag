// steps (sections-library.md) on the page's one surface band: how a touch is settled, each
// step's result drawn from market 7VSg's real settlement on devnet (Dec 3 2026): the Pyth
// update that proved it, the checks the program ran (programs/airbag/src/pyth.rs), the payout.

import Link from 'next/link';

import { PROOF_TX } from '@/lib/links';

// pyth.rs's checks, in the order the program runs them, with this update's values
const CHECKS: [string, string][] = [
  ['owner', 'Pyth, rec5…tFJ'],
  ['type', 'PriceUpdateV2'],
  ['verified', 'Full, Wormhole'],
  ['feed', 'SOL/USD, exponent -8'],
  ['window', 'before 16:55'],
  ['conf', '0.04% of the price'],
  ['level', '$68.5068 ≤ $68.53'],
];

function Term({ title, meta, children }: { title: string; meta: string; children: React.ReactNode }) {
  return (
    <div className="ui ui-panel term" aria-hidden="true">
      <div className="term__head">
        <span className="ui-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="term__title">{title}</span>
        <span className="ui-spacer" />
        <span className="term__meta">{meta}</span>
      </div>
      <div className="term__body">{children}</div>
    </div>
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
                  <Term title="receipt" meta="devnet">
                    <div className="term__ln term__cmd">
                      <span className="term__ps">$</span>npm run receipt -- 53iV…
                    </div>
                    <div className="term__ln"><span className="term__k">account</span>7UVim…LiE</div>
                    <div className="term__ln"><span className="term__k">feed</span>SOL/USD</div>
                    <div className="term__ln"><span className="term__k">price</span>$68.5068 ± 0.0294</div>
                    <div className="term__ln"><span className="term__k">published</span>16:48:22 UTC</div>
                    <div className="term__ln term__ln--ok"><span className="term__k">verified</span>fully</div>
                    <div className="term__ln term__dim">slot 529089004</div>
                  </Term>
                </div>
              </div>
            </div>
          </article>
          <article className="card card--row span-4 m-nolift">
            <span className="step-num">2</span>
            <h3>The program checks it</h3>
            <p>Before anything is paid, Airbag&rsquo;s program checks that the price is genuine, on time, and really hit the level.</p>
            <div className="panel" role="img" aria-label="Seven checks the program runs on the update, all passed, in 16,938 compute units">
              <div className="stage stage--fade-b">
                <div className="at-rise to-edge fit steps__piece">
                  <Term title="pyth.rs" meta="16,938 CU">
                    {CHECKS.map(([k, v]) => (
                      <div className="term__ln term__check" key={k}>
                        <svg className="term__tick" viewBox="0 0 16 16" aria-hidden="true">
                          <path d="m3.5 8.4 2.8 2.8 6.2-6.4" />
                        </svg>
                        <span className="term__k">{k}</span>
                        {v}
                      </div>
                    ))}
                  </Term>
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
                  <Term title="keeper" meta="market 7VSg…">
                    <div className="term__ln"><span className="term__t">16:48:25</span><span className="term__k">prove</span>tip $0.10</div>
                    <div className="term__ln"><span className="term__t">16:48:55</span><span className="term__k">window</span>closed</div>
                    <div className="term__ln term__ln--paid"><span className="term__t">16:49:01</span><span className="term__k">claim</span>$30.00 to CqHY…</div>
                    <div className="term__ln term__dim"><span className="term__t" />25,031 CU</div>
                    <div className="term__ln term__cmd term__next">
                      <span className="term__ps">$</span><i className="term__caret" />
                    </div>
                  </Term>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
