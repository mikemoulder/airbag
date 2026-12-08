// The dealt split hero (assets/layout/hero-split.html, dealt Dec 8): the words on five columns, the
// real thing on six. The picture is one Airbag market window on a silk-folds frame (the page's one
// effect, dealt Dec 8): market 7VSg from devnet, Dec 3 2026. The chart is Coinbase's one-minute
// closes for its window with the Pyth price the program verified marked on it, and the console
// under it prints that market's life from its events (Bought, TouchProven, Claimed), one line at a
// time (layout.js [data-ly-steps]). Every figure is from those transactions.

import Link from 'next/link';

import { MAIN_ACTION, MAIN_ACTION_HREF } from '@/components/site-header';
import { PROOF_TX } from '@/lib/links';

const STORY_MARKET = '7VSgDPajLGsoLhsrogGRWkvs29wEA6ATArB7HdsuvXgm';
const LEVEL = 68.53;
// Coinbase SOL-USD one-minute closes, 16:25 to 17:00 UTC on Dec 3 2026 (/api/sol-history).
const CLOSES = [
  68.72, 68.67, 68.66, 68.79, 68.81, 68.96, 69, 68.88, 68.71, 68.6, 68.64, 68.61, 68.66, 68.67, 68.72, 68.62, 68.77, 68.86,
  68.68, 68.63, 68.63, 68.57, 68.56, 68.42, 68.47, 68.47, 68.55, 68.46, 68.49, 68.46, 68.5, 68.5, 68.46, 68.4, 68.4, 68.42,
];
const PROOF = { minute: 23.37, price: 68.5068 }; // Pyth's print at 16:48:22

const W = 560;
const H = 150;
const LO = 68.3;
const HI = 69.05;
const x = (i: number) => (i / (CLOSES.length - 1)) * W;
const y = (p: number) => H - ((p - LO) / (HI - LO)) * H;
const LINE = CLOSES.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p).toFixed(1)}`).join(' ');
const AREA = `${LINE} L${W} ${H} L0 ${H} Z`;

const LOG: { t: string; tag: string; text: string; note?: string; tone?: 'ok' | 'paid' }[] = [
  { t: '16:41:40', tag: 'buy', text: '30 Yes at 76¢, $22.85', note: 'SOL $68.63' },
  { t: '16:48:22', tag: 'pyth', text: 'SOL/USD $68.5068 ± 0.0294', note: 'Full' },
  { t: '16:48:25', tag: 'prove', text: 'touch at or below $68.53 verified', note: '16,938 CU', tone: 'ok' },
  { t: '16:48:55', tag: 'window', text: 'no earlier touch in 30 s', note: 'final' },
  { t: '16:49:01', tag: 'claim', text: '$30.00 USDC to the Yes holder', note: '+39 s', tone: 'paid' },
];

const PARTNERS = [
  { src: '/brand/pyth.png', name: 'Pyth', text: 'Settled by Pyth' },
  { src: '/brand/phoenix.png', name: 'Phoenix', text: 'Covers Phoenix perps' },
  { src: '/brand/sol.svg', name: 'Solana', text: 'Runs on Solana' },
  { src: '/brand/usdc.svg', name: 'USDC', text: 'Pays in USDC' },
];

export function Hero() {
  return (
    <section className="hero hero--split" data-enter aria-labelledby="hero-h">
      <div className="wrap">
        <div className="hero-text grid hero__grid">
          <div className="hero__text span-5">
            <Link className="hero__kicker" href="/activity">
              <span className="dot" aria-hidden="true" />
              Live on Solana devnet, every trade on chain
            </Link>
            <h1 id="hero-h">SOL price markets that pay on the touch</h1>
            <p className="hero__lead">
              Pick any price and a deadline from 15 minutes to 7 days. If SOL gets there in time, each Yes share pays $1, usually
              within a minute.
            </p>
            <div className="btn-row">
              <Link className="btn btn--primary" href={MAIN_ACTION_HREF}>
                {MAIN_ACTION}
              </Link>
              <Link className="btn btn--secondary" href="/protect">
                Protect a Phoenix trade
              </Link>
            </div>
            <ul className="hero__partners" aria-label="Built with">
              {PARTNERS.map((p) => (
                <li key={p.name}>
                  <span className="ic-tile ic-tile--32 ic-tile--flat">
                    <img className="ic" src={p.src} alt="" width={20} height={20} />
                  </span>
                  {p.text}
                </li>
              ))}
            </ul>
          </div>
          <div
            className="hero__media span-6 start-7 hero__stage"
            data-fx="silk-folds"
            data-fx-seed="2208"
            data-fx-palette='{"bg":"#0d1116","surface":"#161c23","ink":"#f4f1e8","muted":"#9aa3ad","accent":"#2a3440"}'
            data-fx-params='{"tone":2,"speed":0.04,"sheen":0.45,"calmX":0.5,"calmY":0.45}'
            role="img"
            aria-label="A devnet market: 30 Yes on SOL falling to $68.53 bought for $22.85; Pyth published $68.5068 at 16:48:22, the program verified the touch three seconds later and $30.00 was paid at 16:49:01"
          >
            <div className="ui ui-panel mkt" aria-hidden="true">
              <div className="ui-head">
                <span className="ui-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="ui-title">Airbag</span>
                <span className="ui-meta">Market {STORY_MARKET.slice(0, 4)}…</span>
                <span className="ui-spacer" />
                <span className="mkt__pill">Touched · Yes paid</span>
              </div>
              <div className="mkt__q">
                <div>
                  <b>Will SOL fall to $68.53 by 16:55?</b>
                  <span className="ui-meta">Dec 3 · SOL/USD on Pyth</span>
                </div>
                <div className="mkt__px">
                  <span className="mkt__yes">Yes $1.00</span>
                  <span className="mkt__no">No $0.00</span>
                </div>
              </div>
              <svg className="mkt__chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
                <defs>
                  <linearGradient id="mkt-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#ffd84a" stopOpacity="0.35" />
                    <stop offset="1" stopColor="#ffd84a" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={AREA} fill="url(#mkt-fill)" />
                <line x1="0" x2={W} y1={y(LEVEL)} y2={y(LEVEL)} className="mkt__level" />
                <path d={LINE} className="mkt__line" />
                <circle cx={x(PROOF.minute)} cy={y(PROOF.price)} r="5" className="mkt__dot" />
              </svg>
              <div className="mkt__axis ui-meta">
                <span>16:25</span>
                <span className="mkt__lvl">Level $68.53</span>
                <span>17:00</span>
              </div>
              <div className="mkt__log" data-ly-steps="560">
                <div className="mkt__logh">
                  <span>keeper</span>
                  <span>settlement log</span>
                </div>
                {LOG.map((l, i) => (
                  <div className={`mkt__ln${l.tone ? ` mkt__ln--${l.tone}` : ''}`} key={l.t} {...(i ? { 'data-step': '' } : {})}>
                    <span className="mkt__t">{l.t}</span>
                    <span className="mkt__tag">{l.tag}</span>
                    <span className="mkt__txt">{l.text}</span>
                    {l.note && <span className="mkt__note">{l.note}</span>}
                  </div>
                ))}
              </div>
            </div>
            <Link className="ly-float hero__float" href={`/tx/${PROOF_TX}`} aria-label="See the proof transaction">
              <span className="ly-float__row">
                <span className="ly-live">Paid</span>
                <span>16:49:01 UTC</span>
              </span>
              <span className="ly-float__title">$30.00, 39 s after Pyth&rsquo;s price</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
