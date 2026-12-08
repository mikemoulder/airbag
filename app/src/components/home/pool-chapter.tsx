'use client';

// chapter (sections-library.md): the pool in one screen. The frame holds the live crash test,
// read from devnet like /pool (every open market's exposure against what the program holds
// back), and four facts about how the pool stays solvent sit under it.

import { useMemo } from 'react';
import Link from 'next/link';

import { exposureOf } from '@airbag/client';

import { Glyph, type GlyphName } from '@/components/glyph';
import { CrashChart } from '@/components/pool/crash-chart';
import { useBoard, useNowSeconds } from '@/hooks/use-board';
import { usd } from '@/lib/format';

const FACTS: { icon: GlyphName; name: string; line: string }[] = [
  { icon: 'lock', name: 'Payouts locked up front', line: 'Each market’s worst case is set aside at every trade.' },
  { icon: 'activity', name: 'A live crash test', line: 'What the pool pays if SOL moves up to 50% either way.' },
  { icon: 'chart-no-axes-column', name: 'Fair share price', line: 'What the pool holds, minus what it owes.' },
  { icon: 'arrow-down-to-line', name: 'Safe withdrawals', line: 'You can take out anything open markets don’t need.' },
];

export function PoolChapter() {
  const { data: board } = useBoard();
  const nowSeconds = useNowSeconds();
  const markets = board?.markets;
  const ended = markets?.filter((m) => nowSeconds > Number(m.data.deadline)).length ?? 0;
  const exposures = useMemo(() => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    return (markets ?? []).map((m) => exposureOf(m.data, now)).filter((e) => e !== null);
  }, [markets, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="section" id="pool" aria-labelledby="pool-h">
      <div className="wrap">
        <div className="grid">
          <h2 id="pool-h" className="span-5">
            Where the payouts come from
          </h2>
          <div className="span-6 start-7 chapter-text">
            <p className="t-lead muted">
              Liquidity providers put USDC into one shared pool. It takes the other side of every trade and earns what traders pay.
              The chart shows what it would pay out if SOL moved right now.
            </p>
            <Link className="link" href="/pool">
              See the pool
            </Link>
          </div>
        </div>
        <div className="frame frame--lit pool-frame fill">
          <div className="stage stage--fade-b">
            <div className="at-rise to-edge fit pool-frame__piece">
              <div className="ui ui-panel shot">
                <div className="ui-head">
                  <span className="ui-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="ui-title">Pool</span>
                  <span className="ui-meta">Crash test, live from devnet</span>
                  <span className="ui-spacer" />
                  {board && <span className="ui-meta">Held back {usd(board.trade.pool.reserved)}</span>}
                </div>
                <div className="pool-frame__chart">
                  {board ? (
                    <CrashChart exposures={exposures} spot={board.trade.price.price} reserved={board.trade.pool.reserved} compact />
                  ) : (
                    <p className="ui-meta pool-frame__wait">Reading the pool from devnet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="grid chapter-facts">
          {FACTS.map((f) => (
            <div className="span-3" key={f.name}>
              <span className="ic-tile ic-tile--glyph ic-tile--40 fact-ic">
                <Glyph name={f.icon} />
              </span>
              <h3 className="t-card">{f.name}</h3>
              <p className="muted">{f.line}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
