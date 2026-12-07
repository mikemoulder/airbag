'use client';

// SOL's price as a real chart (TradingView's lightweight-charts): recent history from
// /api/sol-history, then every Pyth update appended live. Horizontal lines mark what the
// page is about: a market's level, or a Phoenix position's entry and liquidation price.
// The y-axis always stretches to include every line, so a far level stays on screen.

import { useEffect, useRef } from 'react';
import useSWR from 'swr';
import {
  AreaSeries,
  ColorType,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  LineStyle,
  type UTCTimestamp,
  createChart,
} from 'lightweight-charts';

export type ChartLine = { price: number; label: string; tone: 'yes' | 'no' | 'risk' | 'muted' };
export type ChartRange = '5h' | '1d' | '12d';

type History = { points: { time: number; close: number }[]; source: string };

const TONES: Record<ChartLine['tone'], string> = {
  yes: '#12804a',
  no: '#c4302b',
  risk: '#c4302b',
  muted: '#6b7480',
};

const readHistory = async (url: string): Promise<History> => {
  const res = await fetch(url);
  const body = (await res.json()) as History & { error?: string };
  if (!res.ok || body.error) throw new Error(body.error ?? `history ${res.status}`);
  return body;
};

export function PriceChart({
  range,
  live,
  lines,
  height = 240,
  label,
}: {
  range: ChartRange;
  /** The latest Pyth price and its publish time (unix seconds). */
  live: { price: number; time: number } | null;
  lines: ChartLine[];
  height?: number;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<'Area'> | null>(null);
  const drawn = useRef<IPriceLine[]>([]);
  const extent = useRef<number[]>([]);
  const lastTime = useRef(0);
  const { data } = useSWR(`/api/sol-history?range=${range}`, readHistory, { refreshInterval: 60_000, revalidateOnFocus: false });

  // The chart itself, once.
  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#4a535d',
        fontFamily: 'inherit',
        fontSize: 11,
        attributionLogo: true,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: 'rgba(16,20,24,0.06)' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { horzLine: { labelBackgroundColor: '#101418' }, vertLine: { labelBackgroundColor: '#101418' } },
      handleScroll: false,
      handleScale: false,
      localization: { priceFormatter: (p: number) => `$${p.toFixed(2)}` },
    });
    const s = c.addSeries(AreaSeries, {
      lineColor: '#101418',
      lineWidth: 2,
      topColor: 'rgba(255,216,74,0.35)',
      bottomColor: 'rgba(255,216,74,0.02)',
      priceLineVisible: false,
      lastValueVisible: true,
      autoscaleInfoProvider: (base: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const r = base();
        if (!r || extent.current.length === 0) return r;
        return {
          priceRange: {
            minValue: Math.min(r.priceRange.minValue, ...extent.current),
            maxValue: Math.max(r.priceRange.maxValue, ...extent.current),
          },
        };
      },
    });
    chart.current = c;
    series.current = s;
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      drawn.current = [];
    };
  }, []);

  // History, then the live price on top.
  useEffect(() => {
    const s = series.current;
    if (!s || !data) return;
    const points = data.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.close }));
    s.setData(points);
    lastTime.current = points.at(-1)?.time ?? 0;
    chart.current?.timeScale().fitContent();
  }, [data]);

  useEffect(() => {
    const s = series.current;
    if (!s || !live || !data || lastTime.current === 0) return;
    const time = Math.max(live.time, lastTime.current) as UTCTimestamp;
    s.update({ time, value: live.price });
    lastTime.current = time;
  }, [live, data]);

  // The lines the page is about.
  const key = lines.map((l) => `${l.price}:${l.label}:${l.tone}`).join('|');
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const l of drawn.current) s.removePriceLine(l);
    drawn.current = lines.map((l) =>
      s.createPriceLine({
        price: l.price,
        color: TONES[l.tone],
        lineWidth: l.tone === 'muted' ? 1 : 2,
        lineStyle: l.tone === 'muted' ? LineStyle.Dotted : LineStyle.Dashed,
        axisLabelVisible: true,
        title: l.label,
      }),
    );
    extent.current = lines.map((l) => l.price);
    chart.current?.priceScale('right').applyOptions({ autoScale: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="pchart">
      <div ref={box} className="pchart__plot" style={{ height }} role="img" aria-label={label} />
      <p className="pchart__src ui-meta">{data ? 'Price history from Coinbase, live price from Pyth' : 'Loading the SOL price'}</p>
    </div>
  );
}
