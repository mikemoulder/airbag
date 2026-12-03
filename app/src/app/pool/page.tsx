import type { Metadata } from 'next';

import { PoolView } from '@/components/pool/pool-view';

export const metadata: Metadata = {
  title: 'Pool: the USDC behind every Airbag market',
  description:
    'One pool takes the other side of every market and holds back each one’s worst outcome before it sells. See the vault, the crash test and the book.',
};

export default function PoolPage() {
  return (
    <main id="top">
      <section className="section app-section" aria-labelledby="pool-h">
        <div className="wrap">
          <p className="t-label muted">The pool</p>
          <h1 id="pool-h" className="page-title protect__title">
            Every payout is in the vault before anyone can win it
          </h1>
          <p className="t-lead page-lead">
            One USDC pool takes the other side of every market. Before it sells, the program holds back the worst outcome of each
            market, and it refuses any buy the vault could not pay.
          </p>
          <PoolView />
        </div>
      </section>
    </main>
  );
}
