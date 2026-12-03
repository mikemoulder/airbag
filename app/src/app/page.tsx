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
import Link from 'next/link';

export default function Home() {
  return (
    <main id="top">
      <Hero />

      <section className="section" id="board" aria-labelledby="board-h" style={{ '--hm': 2 } as React.CSSProperties}>
        <div className="wrap">
          <div className="grid">
            <h2 id="board-h" className="span-5">
              Every level and deadline, priced live
            </h2>
            <div className="span-6 start-7 chapter-text">
              <p className="t-lead muted">
                Pick a deadline and a level, or type your own. Each Yes pays $1 if SOL touches it in time.
              </p>
              <Link className="link" href="/activity">
                See every trade
              </Link>
            </div>
          </div>
          <Board />
        </div>
      </section>

      <ProtectSplit />
      <SettleSteps />

      {/* word-highlight: one statement of 12 to 40 words in its own section, one strong word */}
      <section className="section statement" id="backing" data-moment="word-highlight" aria-label="The backing rule">
        <div className="wrap">
          <p className="t-label">The backing rule</p>
          <p className="mo-wh__text">
            Every trade sets aside enough USDC to pay the larger side of its market in full, and the program refuses any trade
            that would leave <strong>a payout unbacked</strong>.
          </p>
        </div>
      </section>

      <PoolChapter />
      <Faq />
    </main>
  );
}
