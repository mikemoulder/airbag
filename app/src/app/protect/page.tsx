import type { Metadata } from 'next';
import Link from 'next/link';

import { Protect } from '@/components/protect/protect';

export const metadata: Metadata = {
  title: 'Protect: insurance for your Phoenix trade',
  description:
    'If SOL hits your liquidation price on Phoenix, Airbag cover pays you back in USDC. Find your trade, pick 1, 3 or 7 days, pay a small fee.',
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
              Insurance for your Phoenix trade
            </h1>
            <ol className="span-6 start-7 how" aria-label="How cover works">
              <li>
                <b>1</b>
                <span>Paste your wallet or connect it. We find your open SOL trades on Phoenix.</span>
              </li>
              <li>
                <b>2</b>
                <span>Phoenix&rsquo;s risk engine gives us the exact price where your trade gets liquidated.</span>
              </li>
              <li>
                <b>3</b>
                <span>
                  Pick 1, 3 or 7 days. If SOL hits that price in time, you get paid in USDC.{' '}
                  <Link className="link" href="/#settlement">
                    How payouts work
                  </Link>
                </span>
              </li>
            </ol>
          </div>
          <Protect />
        </div>
      </section>
    </main>
  );
}
