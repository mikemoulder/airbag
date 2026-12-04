import type { Metadata } from 'next';
import Link from 'next/link';

import { ActivityApp } from '@/components/activity/activity-app';
import { PROOF_TX } from '@/lib/links';

export const metadata: Metadata = {
  title: 'Activity: every buy, touch proof and payout on Airbag',
  description: 'The Airbag program’s recent transactions on devnet, decoded from its own events.',
};

// One screen, like Protect: the heading row, then the live Activity window filling what the
// screen leaves (it grows with its content below 1280).
export default function ActivityPage() {
  return (
    <main id="top">
      <section className="section app-page" id="activity-app" aria-labelledby="activity-h">
        <div className="wrap">
          <div className="grid">
            <h1 id="activity-h" className="span-5 page-title">
              Every buy, touch and payout, decoded
            </h1>
            <div className="span-6 start-7 chapter-text">
              <p className="t-lead muted">
                Read live from the Airbag program&rsquo;s own events on devnet. Each receipt shows what the program checked, down
                to the signed Pyth price behind a settlement.
              </p>
              <Link className="link" href={`/tx/${PROOF_TX}`}>
                See a real settlement
              </Link>
            </div>
          </div>
          <ActivityApp />
        </div>
      </section>
    </main>
  );
}
