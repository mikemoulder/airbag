import { Board } from '@/components/board/board';

export default function MarketsPage() {
  return (
    <main id="top">
      <section className="section app-section board-section" id="trade" aria-labelledby="trade-h">
        <div className="wrap">
          <h1 id="trade-h" className="board-title">Will SOL touch your price before your deadline?</h1>
          <p className="t-lead board-lead">
            Pick any price and any deadline from 5 minutes to 7 days. If Pyth&rsquo;s signed SOL price reaches it at any moment before then,
            each Yes pays $1, usually within a minute.
          </p>
          <Board />
        </div>
      </section>
    </main>
  );
}
