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
  type ISeriesMarkersPluginApi,
  type Time,
  type UTCTimestamp,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';

export type ChartLine = { price: number; label: string; tone: 'yes' | 'no' | 'risk' | 'muted' };
export type ChartRange = '5h' | '1d' | '12d';
/** A price the program verified, drawn into the line at its publish time and marked. */
export type ChartProof = { time: number; price: number; label: string; tone: ChartLine['tone']; below: boolean };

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
  window,
  proof,
  live,
  lines,
  height = 240,
  label,
}: {
  range: ChartRange;
  /** A fixed span of the past (unix seconds), for a finished market: no live updates. */
  window?: { from: number; to: number };
  proof?: ChartProof;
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
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const url = window ? `/api/sol-history?from=${window.from}&to=${window.to}` : `/api/sol-history?range=${range}`;
  const { data } = useSWR(url, readHistory, { refreshInterval: window ? 0 : 60_000, revalidateOnFocus: false });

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
    markers.current = createSeriesMarkers(s, []);
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      markers.current = null;
      drawn.current = [];
    };
  }, []);

  // History, then the live price on top.
  useEffect(() => {
    const s = series.current;
    if (!s || !data) return;
    const byTime = new Map(data.points.map((p) => [p.time, p.close]));
    if (proof) byTime.set(proof.time, proof.price);
    const points = [...byTime]
      .sort((a, b) => a[0] - b[0])
      .map(([time, value]) => ({ time: time as UTCTimestamp, value }));
    s.setData(points);
    markers.current?.setMarkers(
      proof
        ? [{ time: proof.time as UTCTimestamp, position: proof.below ? 'belowBar' : 'aboveBar', shape: 'circle', color: TONES[proof.tone], text: proof.label }]
        : [],
    );
    lastTime.current = points.at(-1)?.time ?? 0;
    chart.current?.timeScale().fitContent();
  }, [data, proof?.time, proof?.price]);

  useEffect(() => {
    const s = series.current;
    if (!s || !live || !data || lastTime.current === 0 || window) return;
    const time = Math.max(live.time, lastTime.current) as UTCTimestamp;
    s.update({ time, value: live.price });
    lastTime.current = time;
  }, [live, data, window]);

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
      <p className="pchart__src ui-meta">{!data
          ? 'Loading the SOL price'
          : window
            ? `Price history from Coinbase${proof ? '; the dot is the Pyth price the program verified' : ''}`
            : 'Price history from Coinbase, live price from Pyth'}</p>
    </div>
  );
}
