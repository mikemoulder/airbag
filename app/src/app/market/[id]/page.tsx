import type { Metadata } from 'next';

import { MarketView } from '@/components/market/market-view';

export const metadata: Metadata = {
  title: 'Market: one SOL touch market on Airbag',
  description: 'One market: its live chance, the Pyth price that settled it, its book and every transaction about it.',
};

export default async function MarketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main id="top">
      <section className="section app-page" id="market-app" aria-label="Market">
        <div className="wrap">
          <MarketView id={id} />
        </div>
      </section>
    </main>
  );
}
