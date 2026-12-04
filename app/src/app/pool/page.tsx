import type { Metadata } from 'next';

import { PoolView } from '@/components/pool/pool-view';

export const metadata: Metadata = {
  title: 'Pool: the USDC behind every Airbag market',
  description:
    'One pool takes the other side of every market and holds back each one’s worst outcome before it sells. See the vault, the crash test and the book.',
};

// One screen, like Protect: the heading row, then the live Pool window filling what the screen
// leaves (it grows with its content below 1280).
export default function PoolPage() {
  return (
    <main id="top">
      <section className="section app-page" id="pool-app" aria-labelledby="pool-h">
        <div className="wrap">
          <div className="grid">
            <h1 id="pool-h" className="span-5 page-title">
              The pool behind every market
            </h1>
            <div className="span-6 start-7 chapter-text">
              <p className="t-lead muted">
                One USDC pool takes the other side of every market. Before it sells, the program holds back each market&rsquo;s
                worst outcome, and it refuses any buy the vault could not pay.
              </p>
              <a className="link" href="#lp">
                Deposit test USDC
              </a>
            </div>
          </div>
          <PoolView />
        </div>
      </section>
    </main>
  );
}
