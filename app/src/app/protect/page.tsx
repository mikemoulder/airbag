import type { Metadata } from 'next';
import Link from 'next/link';

import { Protect } from '@/components/protect/protect';

export const metadata: Metadata = {
  title: 'Protect: cover a Phoenix perp at its liquidation price',
  description:
    'Airbag reads your open Phoenix perps, asks Phoenix’s risk engine where each is liquidated, and sells a Yes that pays the moment Pyth’s SOL price touches it.',
};

// One screen, like the home page's board: the heading row, then the live Protect window filling
// what the screen leaves (it grows with its content below 1280).
export default function ProtectPage() {
  return (
    <main id="top">
      <section className="section app-page" id="protect-app" aria-labelledby="protect-h">
        <div className="wrap">
          <div className="grid">
            <h1 id="protect-h" className="span-5 page-title">
              Liquidation cover for Phoenix SOL perps
            </h1>
            <div className="span-6 start-7 chapter-text">
              <p className="t-lead muted">
                Airbag reads a wallet&rsquo;s open Phoenix perps and each liquidation price from Hawkeye. One click buys a Yes
                there: if Pyth&rsquo;s SOL price touches it first, the pool pays you in USDC.
              </p>
              <Link className="link" href="/#settlement">
                See how a touch is settled
              </Link>
            </div>
          </div>
          <Protect />
        </div>
      </section>
    </main>
  );
}
