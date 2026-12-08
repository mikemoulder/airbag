// The home page, built by the design-taste-frontend run (plan: .taste-skill/plan.md).
// kind software · hero centred · type familjen · palette brand (ink, white, the logo's yellow)
// · radius sharp · nav-centre · footer-statement · close-word · rhythm surface-pairs · buttons
// pill · our own mark · lit ground sand · effect grain-gradient in the hero frame · moment
// word-highlight in the statement section.

import { Board } from '@/components/board/board';
import { Faq } from '@/components/home/faq';
import { Hero } from '@/components/home/hero';
import { PoolChapter } from '@/components/home/pool-chapter';
import { ProtectSplit } from '@/components/home/protect-split';
import { SettleSteps } from '@/components/home/settle-steps';
import { Glyph } from '@/components/glyph';
import Link from 'next/link';

export default function Home() {
  return (
    <main id="top">
      <Hero />

      <section className="section" id="board" aria-labelledby="board-h" style={{ '--hm': 2 } as React.CSSProperties}>
        <div className="wrap">
          <div className="grid">
            <h2 id="board-h" className="span-5">
              Pick a price, pick a deadline
            </h2>
            <ol className="span-6 start-7 how" aria-label="How a trade works">
              <li>
                <b>
                  <Glyph name="crosshair" size={16} />
                </b>
                <span>Choose a price SOL might reach and when the market closes.</span>
              </li>
              <li>
                <b>
                  <Glyph name="scale" size={16} />
                </b>
                <span>Buy Yes if you think it gets there, No if you think it won&rsquo;t.</span>
              </li>
              <li>
                <b>
                  <Glyph name="wallet" size={16} />
                </b>
                <span>
                  Each winning share pays $1, straight to your wallet. <Link className="link" href="/activity">See recent trades</Link>
                </span>
              </li>
            </ol>
          </div>
          <Board />
        </div>
      </section>

      <ProtectSplit />
      <SettleSteps />

      {/* word-highlight: one statement of 12 to 40 words in its own section, one strong word */}
      <section className="section statement" id="backing" data-moment="word-highlight" aria-label="The backing rule">
        <div className="wrap">
          <p className="t-label">Why winners always get paid</p>
          <p className="mo-wh__text">
            The money for every possible payout is locked before a trade goes through. If the pool could not pay a market in full,
            the program <strong>refuses the trade</strong>.
          </p>
        </div>
      </section>

      <PoolChapter />
      <Faq />
    </main>
  );
}
