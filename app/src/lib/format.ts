// Display formatting. Chain values stay bigint until this last step.

import { math } from '@airbag/client';

const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** USDC base units (6 decimals) as dollars. */
export function usd(base: bigint): string {
  return usdFmt.format(Number(base) / 1e6);
}

export function usdRound(base: bigint): string {
  return usdWhole.format(Number(base) / 1e6);
}

/** A Pyth-scaled price as dollars, with as many decimals as the level needs. */
export function price(value: bigint, exponent = -8, decimals = 2): string {
  const n = Number(value) * 10 ** exponent;
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Signed distance from spot, in percent. */
export function move(level: bigint, spot: bigint): string {
  const pct = (Number(level) / Number(spot) - 1) * 100;
  const digits = Math.abs(pct) < 1 ? 2 : 1;
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(digits)}%`;
}

/** A fixed-point probability as a percentage. */
export function pct(fx: bigint): string {
  const p = math.toNumber(fx) * 100;
  if (p >= 99.95) return '100%';
  if (p < 0.1) return 'under 0.1%';
  return `${p.toFixed(p < 10 ? 1 : 0)}%`;
}

/** A fixed-point price per $1 of payout, in cents. */
export function cents(fx: bigint): string {
  const c = math.toNumber(fx) * 100;
  if (c < 0.1) return 'under 0.1¢';
  return `${c.toFixed(c < 10 ? 1 : 0)}¢`;
}

/** "in 12 min", "in 3 h 05 min", "in 2 days 4 h". */
export function until(seconds: bigint | number): string {
  let s = Math.max(0, Math.round(Number(seconds)));
  if (s < 60) return `in ${s} s`;
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const h = Math.floor(s / 3_600);
  s -= h * 3_600;
  const m = Math.floor(s / 60);
  if (d > 0) return `in ${d} day${d > 1 ? 's' : ''}${h ? ` ${h} h` : ''}`;
  if (h > 0) return `in ${h} h ${String(m).padStart(2, '0')} min`;
  return `in ${m} min`;
}

/** "12 s ago", "4 min ago". */
export function ago(seconds: bigint | number): string {
  const s = Math.max(0, Math.round(Number(seconds)));
  if (s < 90) return `${s} s ago`;
  if (s < 5_400) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3_600)} h ago`;
}

/** A unix time in the reader's own time zone: "17:40" today, "Sat 17:40" otherwise. */
export function when(unix: bigint | number, now: number = Date.now() / 1000): string {
  const d = new Date(Number(unix) * 1000);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const sameDay = new Date(now * 1000).toDateString() === d.toDateString();
  if (sameDay) return time;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${time}`;
}

export function short(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Dollars typed by a person, as USDC base units; null when it is not a usable amount. */
export function parseUsd(text: string): bigint | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{0,6})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return BigInt(whole) * 1_000_000n + BigInt((frac + '000000').slice(0, 6));
}

/** A price typed by a person, as a Pyth-scaled integer at `exponent`; null when unusable. */
export function parsePrice(text: string, exponent = -8): bigint | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{0,8})?$/.test(clean)) return null;
  const digits = -exponent;
  const [whole, frac = ''] = clean.split('.');
  return BigInt(whole) * 10n ** BigInt(digits) + BigInt((frac + '0'.repeat(digits)).slice(0, digits));
}
