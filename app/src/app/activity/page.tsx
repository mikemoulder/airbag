import type { Metadata } from 'next';

import { ActivityFeed } from '@/components/activity/feed';

export const metadata: Metadata = {
  title: 'Activity: every buy, touch proof and payout on Airbag',
  description: 'The Airbag program’s recent transactions on devnet, decoded from its own events.',
};

export default function ActivityPage() {
  return (
    <main id="top">
      <section className="section app-section" aria-labelledby="activity-h">
        <div className="wrap">
          <h1 id="activity-h" className="page-title">Activity</h1>
          <p className="t-lead page-lead">
            Every buy, touch proof and payout on devnet, read from the program&rsquo;s own events. Each receipt shows the signed Pyth
            price behind a settlement.
          </p>
          <ActivityFeed limit={60} />
        </div>
      </section>
    </main>
  );
}
