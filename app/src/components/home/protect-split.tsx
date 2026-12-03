// split-text-left (sections-library.md): what Protect does beside the Protect screen. The
// position in the window is a real one, read on Dec 3 2026 from a public Phoenix wallet
// (ExBBZ...): short 24.93 SOL from $68.27, Hawkeye's liquidation price $97.16. Its cover is
// what the pool quoted for it that day: $721 paid on a touch of $97.16 within a day, for $0.36.

import Link from 'next/link';

export function ProtectSplit() {
  return (
    <section className="section" id="protect" aria-labelledby="protect-h" style={{ '--hm': 2 } as React.CSSProperties}>
      <div className="wrap">
        <div className="grid fill">
          <div className="span-5 split-text">
            <h2 id="protect-h">Liquidation cover for Phoenix perps</h2>
            <p className="t-lead">
              Enter a wallet and Airbag reads its open Phoenix positions with each one&rsquo;s liquidation price. One click buys
              Yes at that price, so a touch pays you.
            </p>
            <ul className="split-text__facts">
              <li>Positions from the Phoenix API</li>
              <li>Liquidation prices from Hawkeye, Phoenix&rsquo;s own risk view</li>
              <li>Paid on Pyth&rsquo;s price, whatever happens on Phoenix</li>
            </ul>
            <Link className="link" href="/protect">
              Find cover for a wallet
            </Link>
          </div>
          <div
            className="frame frame--split frame--lit frame--fill span-6 start-7"
            role="img"
            aria-label="A Phoenix short of 24.93 SOL from $68.27 with its liquidation price at $97.16, and one day of cover paying $721 for $0.36"
          >
            <div className="stage stage--fade-br">
              <div className="at-corner to-edge protect-shot">
                <div className="ui ui-panel shot" aria-hidden="true">
                  <div className="ui-head">
                    <span className="ui-dots">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="ui-title">Protect</span>
                    <span className="ui-meta">ExBB…UhwH on Phoenix</span>
                  </div>
                  <div className="shot__body">
                    <div className="shot__row">
                      <span className="ui-meta">Position</span>
                      <b>SOL-PERP short 24.93 SOL</b>
                    </div>
                    <div className="shot__row">
                      <span className="ui-meta">Entry</span>
                      <b className="mono">$68.27</b>
                    </div>
                    <div className="shot__row">
                      <span className="ui-meta">Liquidation price</span>
                      <b className="mono">$97.16</b>
                      <span className="ui-chip ui-chip--ink">Hawkeye</span>
                    </div>
                    <div className="shot__cover">
                      <div className="shot__row">
                        <span className="ui-meta">Cover for 1 day</span>
                        <b>Yes at $97.16</b>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">Pays on a touch</span>
                        <b className="mono">$721.00</b>
                      </div>
                      <div className="shot__row">
                        <span className="ui-meta">Costs</span>
                        <b className="mono">$0.36</b>
                      </div>
                      <span className="ui-btn shot__buy">Buy cover for $0.36</span>
                    </div>
                    <div className="shot__label ui-meta">How the cover pays</div>
                    <ol className="shot__steps">
                      <li>
                        <span className="shot__dot" />
                        SOL touches $97.16 on Pyth before the deadline
                      </li>
                      <li>
                        <span className="shot__dot" />
                        Anyone proves the touch on chain
                      </li>
                      <li>
                        <span className="shot__dot shot__dot--on" />
                        $721.00 lands in this wallet
                      </li>
                    </ol>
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
