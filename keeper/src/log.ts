// One line per event, readable on camera: time, kind, then what happened.

import type { Address } from '@solana/kit';

const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));

export function log(kind: string, message: string): void {
  const time = new Date().toISOString().slice(11, 19);
  console.log(`${time} ${pad(kind, 8)} ${message}`);
}

export function short(address: Address | string): string {
  return `${address.slice(0, 4)}..${address.slice(-4)}`;
}

/** A Pyth integer price as dollars. */
export function dollars(value: bigint, exponent = -8, digits = 4): string {
  return `$${(Number(value) * 10 ** exponent).toFixed(digits)}`;
}

/** USDC base units as dollars. */
export function usdc(value: bigint): string {
  return `$${(Number(value) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}
