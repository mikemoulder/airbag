'use client';

// The crash test as a chart: what the pool pays if SOL moves to each price and stays
// there, against what the program holds back. One series (a step line with a light
// wash), one y-axis, a hairline for the reserve, a crosshair that snaps to the nearest
// half percent (keyboard too), and the same numbers as a table.

import { useEffect, useMemo, useRef, useState } from 'react';

import { type Exposure, type Scenario, crashTest, isTouched } from '@airbag/client';

import { usd } from '@/lib/format';

const RANGE_BPS = 5_000; // -50% to +50%
const FINE_BPS = 10; // the line: 0.1% steps, so a jump sits within a pixel of its level
const SNAP_BPS = 50; // the crosshair: 0.5% steps
const HEIGHT = 280;
const COMPACT_HEIGHT = 232;
const PAD = { top: 28, right: 16, bottom: 44, left: 64 };

const pct = (bps: number) => (Math.abs(bps) / 100).toLocaleString('en-US', { maximumFractionDigits: 1 });
const fmtMove = (bps: number) => `${bps > 0 ? '+' : bps < 0 ? '−' : ''}${pct(bps)}%`;
const fmtPrice = (p: bigint) => `$${(Number(p) / 1e8).toFixed(2)}`;
const dollars = (base: bigint) => Number(base) / 1e6;

/** Round y ticks up to `max` dollars: steps of 1, 2 or 5 times a power of ten. */
function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const top = Math.ceil(max / step - 1e-9) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

/** One style per axis: in full below $10,000, compact on an axis that reaches it. */
function tickText(v: number, compact: boolean): string {
  return compact
    ? `$${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}K`
    : `$${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function moveText(s: Scenario): string {
  if (s.moveBps === 0) return `if SOL stays at ${fmtPrice(s.price)}`;
  return `if SOL ${s.moveBps > 0 ? 'rises' : 'falls'} ${pct(s.moveBps)}% to ${fmtPrice(s.price)}`;
}

function touchedCount(exposures: Exposure[], price: bigint): number {
  return exposures.filter((e) => e.owed === null && isTouched(e.direction, price, e.level)).length;
}

/** The crash test every 0.1% from -50% to +50%, its costliest outcome (at the smallest move that
 * reaches it) and that outcome in one sentence, for the chart and the panel that holds it. */
export function crashCurve(exposures: Exposure[], spot: bigint, reserved: bigint) {
  const moves = Array.from({ length: (2 * RANGE_BPS) / FINE_BPS + 1 }, (_, i) => -RANGE_BPS + i * FINE_BPS);
  const fine = crashTest(exposures, spot, moves);
  const worst = fine.reduce((a, b) =>
    b.payout > a.payout || (b.payout === a.payout && Math.abs(b.moveBps) < Math.abs(a.moveBps)) ? b : a,
  );
  const summary =
    exposures.length === 0
      ? 'No market is open, so no move of SOL costs the pool anything.'
      : worst.payout === 0n
        ? `No move between −50% and +50% costs the pool anything. It holds back ${usd(reserved)} for its markets.`
        : `The most the pool pays for a move like this is ${usd(worst.payout)}, ${moveText(worst)}. It holds back ${usd(reserved)}: enough for any path, even one that swings both ways.`;
  return { fine, worst, summary };
}

/** `compact`: the plot alone (the home page's frame); the full chart adds the pointer, the keys and
 * the table. Its summary sentence goes in the panel's head (crashCurve), never under the plot. */
export function CrashChart({
  exposures,
  spot,
  reserved,
  compact = false,
}: {
  exposures: Exposure[];
  spot: bigint;
  reserved: bigint;
  compact?: boolean;
}) {
  const HEIGHT_PX = compact ? COMPACT_HEIGHT : HEIGHT;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [focus, setFocus] = useState<number | null>(null); // bps, snapped

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(300, Math.floor(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { fine, worst, summary } = useMemo(() => crashCurve(exposures, spot, reserved), [exposures, spot, reserved]);

  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT_PX - PAD.top - PAD.bottom;
  const yTicks = niceTicks(dollars(reserved > worst.payout ? reserved : worst.payout) * 1.15);
  const yMax = yTicks[yTicks.length - 1];
  const compactAxis = yMax >= 10_000;
  const x = (bps: number) => PAD.left + ((bps + RANGE_BPS) / (2 * RANGE_BPS)) * plotW;
  const yOf = (usdValue: number) => PAD.top + plotH - (usdValue / yMax) * plotH;
  const y = (base: bigint) => yOf(dollars(base));

  // A step line: hold each payout until the next price, then jump.
  let line = '';
  fine.forEach((s, i) => {
    line += i === 0 ? `M${x(s.moveBps)},${y(s.payout)}` : `H${x(s.moveBps)}V${y(s.payout)}`;
  });
  const area = `${line}V${y(0n)}H${x(-RANGE_BPS)}Z`;

  const snapped = focus === null ? null : (fine.find((s) => s.moveBps === focus) ?? null);
  const pick = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const bps = ((clientX - r.left - PAD.left) / plotW) * 2 * RANGE_BPS - RANGE_BPS;
    setFocus(Math.max(-RANGE_BPS, Math.min(RANGE_BPS, Math.round(bps / SNAP_BPS) * SNAP_BPS)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 500 : SNAP_BPS;
    if (e.key === 'ArrowLeft') setFocus((f) => Math.max(-RANGE_BPS, (f ?? 0) - step));
    else if (e.key === 'ArrowRight') setFocus((f) => Math.min(RANGE_BPS, (f ?? 0) + step));
    else if (e.key === 'Home') setFocus(-RANGE_BPS);
    else if (e.key === 'End') setFocus(RANGE_BPS);
    else if (e.key === 'Escape') setFocus(null);
    else return;
    e.preventDefault();
  };

  const xTicks = width < 560 ? [-5_000, 0, 5_000] : [-5_000, -2_500, 0, 2_500, 5_000];
  const table = fine.filter((s) => s.moveBps % 500 === 0);
  // Labels sit apart: the reserve's on the side away from the costliest point, and the
  // point's own label only where the reserve's line does not already run through it.
  const worstRight = worst.moveBps >= 0;
  const labelWorst = worst.payout > 0n && Math.abs(y(worst.payout) - y(reserved)) > 22;
  const empty = exposures.length === 0;

  // compact: a still picture of the live book (the home page); the full chart reads by pointer and keys
  const live = compact
    ? { role: 'img', 'aria-label': summary }
    : {
        tabIndex: 0,
        role: 'group',
        'aria-label': `What the pool pays if SOL moves to a price and stays there until every deadline. ${summary} Use the arrow keys to read the payout at each price.`,
        onPointerMove: (e: React.PointerEvent) => pick(e.clientX),
        onPointerLeave: () => setFocus(null),
        onKeyDown: onKey,
        onBlur: () => setFocus(null),
      };

  return (
    <figure className="viz">
      <div ref={box} className="viz__plot" {...live}>
        <svg width={width} height={HEIGHT_PX} aria-hidden="true">
          {yTicks.map((t) => (
            <g key={t}>
              <line className="viz__grid" x1={PAD.left} x2={width - PAD.right} y1={yOf(t)} y2={yOf(t)} />
              <text className="viz__tick" x={PAD.left - 10} y={yOf(t) + 4} textAnchor="end">
                {tickText(t, compactAxis)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} className="viz__tick" y={HEIGHT_PX - PAD.bottom + 18} textAnchor={t === -5_000 ? 'start' : t === 5_000 ? 'end' : 'middle'}>
              <tspan x={x(t)}>{fmtMove(t)}</tspan>
              <tspan x={x(t)} dy="14">
                {fmtPrice((spot * BigInt(10_000 + t)) / 10_000n)}
              </tspan>
            </text>
          ))}

          <line className="viz__now" x1={x(0)} x2={x(0)} y1={PAD.top} y2={PAD.top + plotH} />
          <text className="viz__note" x={x(0) + (worstRight ? -6 : 6)} y={PAD.top - 10} textAnchor={worstRight ? 'end' : 'start'}>
            SOL now
          </text>

          {reserved > 0n && (
            <>
              <line className="viz__ref" x1={PAD.left} x2={width - PAD.right} y1={y(reserved)} y2={y(reserved)} />
              <text
                className="viz__note"
                x={worstRight ? PAD.left + 4 : width - PAD.right}
                y={y(reserved) - 8}
                textAnchor={worstRight ? 'start' : 'end'}
              >
                Held back {usd(reserved)}
              </text>
            </>
          )}

          <path className="viz__wash" d={area} />
          <path className="viz__line" d={line} />

          {worst.payout > 0n && <circle className="viz__dot" cx={x(worst.moveBps)} cy={y(worst.payout)} r={4} />}
          {labelWorst && (
            <text
              className="viz__note"
              x={x(worst.moveBps) + (worstRight ? 10 : -10)}
              y={y(worst.payout) - 10}
              textAnchor={worstRight ? 'start' : 'end'}
            >
              At most {usd(worst.payout)}
            </text>
          )}

          {snapped && <line className="viz__cross" x1={x(snapped.moveBps)} x2={x(snapped.moveBps)} y1={PAD.top} y2={PAD.top + plotH} />}
          <line className="viz__axis" x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} />
        </svg>
        {/* the home page's still frame says why it is flat; the full chart's panel head already does */}
        {empty && compact && <p className="viz__empty">No market is open, so the pool owes nothing at any price.</p>}
        {snapped && (
          <div
            className="viz__tip"
            style={{ left: Math.min(Math.max(x(snapped.moveBps) + 12, 8), width - 196), top: PAD.top + 8 }}
            aria-hidden="true"
          >
            <strong>{usd(snapped.payout)}</strong>
            <span>
              if SOL goes to {fmtPrice(snapped.price)} ({fmtMove(snapped.moveBps)})
            </span>
            <span className="muted">
              {touchedCount(exposures, snapped.price)} market{touchedCount(exposures, snapped.price) === 1 ? '' : 's'} touched on the way
            </span>
          </div>
        )}
      </div>
      {!compact && (
        <p className="sr-only" aria-live="polite">
          {snapped ? `SOL at ${fmtPrice(snapped.price)}, ${fmtMove(snapped.moveBps)}: the pool pays ${usd(snapped.payout)}.` : ''}
        </p>
      )}
      {!compact && (
      <details className="viz__table">
        <summary>Show the numbers</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">SOL moves</th>
              <th scope="col">SOL at</th>
              <th scope="col">Markets touched</th>
              <th scope="col">Pool pays</th>
            </tr>
          </thead>
          <tbody>
            {table.map((s) => (
              <tr key={s.moveBps}>
                <td>{fmtMove(s.moveBps)}</td>
                <td className="mono">{fmtPrice(s.price)}</td>
                <td className="mono">{touchedCount(exposures, s.price)}</td>
                <td className="mono">{usd(s.payout)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      )}
    </figure>
  );
}
