import type { Metadata } from 'next';

import { Protect } from '@/components/protect/protect';

export const metadata: Metadata = {
  title: 'Protect: cover a Phoenix perp at its liquidation price',
  description:
    'Airbag reads your open Phoenix perps, asks Phoenix’s risk engine where each is liquidated, and sells a Yes that pays the moment Pyth’s SOL price touches it.',
};

export default function ProtectPage() {
  return (
    <main id="top">
      <section className="section app-section" aria-labelledby="protect-h">
        <div className="wrap">
          <p className="t-label muted">Airbag Protect</p>
          <h1 id="protect-h" className="page-title protect__title">
            Get paid the moment SOL reaches your liquidation price
          </h1>
          <p className="t-lead page-lead">
            Airbag reads your open Phoenix perps and asks Hawkeye, Phoenix&rsquo;s own risk engine, where each one is liquidated. One
            click buys a Yes at that price: if Pyth&rsquo;s SOL price touches it before your deadline, the pool pays you in USDC,
            usually within a minute.
          </p>
          <Protect />
        </div>
      </section>
    </main>
  );
}
