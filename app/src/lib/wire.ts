// JSON with bigints, for chain data crossing from a route handler to the browser.

const TAG = '$big';

export function toWire(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? { [TAG]: v.toString() } : v));
}

export function fromWire<T>(text: string): T {
  return JSON.parse(text, (_key, v) => (v && typeof v === 'object' && TAG in v && Object.keys(v).length === 1 ? BigInt(v[TAG]) : v)) as T;
}
