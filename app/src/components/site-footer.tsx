// footer.closing (layout-v4.md): the dealt close-word as row 1 and the links as row 2, on the
// dealt footer-statement ground (the lit ground, inset 8px by system.css).

import Link from 'next/link';

import { AIRBAG_PROGRAM_ADDRESS } from '@airbag/client';

import { explorerAddress } from '@/lib/links';

import { MAIN_ACTION, MAIN_ACTION_HREF } from './site-header';

const ARROW = (
  <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
    <path className="m-arrow__stem" d="M1 6h8" />
    <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
  </svg>
);

export function SiteFooter() {
  return (
    <footer className="footer closing footer--statement" aria-labelledby="close-h">
      <div className="wrap">
        <div className="closing__cta close--word">
          <div className="section-head--split">
            <div>
              <h2 id="close-h">Ready to make a call on SOL?</h2>
              <p className="t-lead">It runs on devnet with test USDC. Connect a wallet and get $1,000 to start.</p>
            </div>
            <Link className="btn btn--primary" href={MAIN_ACTION_HREF}>
              {MAIN_ACTION}
              {ARROW}
            </Link>
          </div>
          <p className="close__word" aria-hidden="true">
            Airbag
          </p>
        </div>
        <div className="closing__links">
          <div className="grid">
            <div className="span-4 stack-4">
              <Link className="nav__logo" href="/">
                Airbag
              </Link>
              <p className="footer__lede">Yes or No markets on the SOL price, settled by Pyth.</p>
            </div>
            <div className="span-2 footer__col">
              <h3>Markets</h3>
              <ul>
                <li>
                  <Link href="/#board">The board</Link>
                </li>
                <li>
                  <Link href="/activity">Activity</Link>
                </li>
              </ul>
            </div>
            <div className="span-2 footer__col">
              <h3>Protect</h3>
              <ul>
                <li>
                  <Link href="/protect">Look up a wallet</Link>
                </li>
                <li>
                  <Link href="/#protect">How cover works</Link>
                </li>
              </ul>
            </div>
            <div className="span-2 footer__col">
              <h3>Pool</h3>
              <ul>
                <li>
                  <Link href="/pool">Crash test</Link>
                </li>
                <li>
                  <Link href="/pool#lp-h">Provide liquidity</Link>
                </li>
              </ul>
            </div>
            <div className="span-2 footer__col">
              <h3>Integrations</h3>
              <ul>
                <li>
                  <a href="https://docs.pyth.network/price-feeds" target="_blank" rel="noreferrer">
                    Pyth price feeds
                  </a>
                </li>
                <li>
                  <a href="https://phoenix.trade" target="_blank" rel="noreferrer">
                    Phoenix perps
                  </a>
                </li>
                <li>
                  <a href={explorerAddress(AIRBAG_PROGRAM_ADDRESS)} target="_blank" rel="noreferrer">
                    The program
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <div className="footer__legal">
            <span>&copy; 2026 Airbag. Devnet only: test USDC has no value. Product names and logos are trademarks of their owners.</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
