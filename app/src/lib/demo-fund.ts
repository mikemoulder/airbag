// Who gets devnet SOL from the demo sponsor, and how much. The demo wallet is a key made in
// the visitor's browser; it needs a little SOL for fees and a market's rent before the test
// USDC faucet and a first trade work. The sponsor pays that, once per wallet, inside limits
// that keep one visitor (or one script) from draining it. Pure, so it is tested on its own;
// the route reads the chain and applies it.

/** What a demo wallet receives: enough for the faucet, opening a market and several trades. */
export const DEMO_GRANT_LAMPORTS = 50_000_000n; // 0.05 SOL
/** A wallet holding at least this already has what it needs. */
export const ENOUGH_LAMPORTS = 20_000_000n; // 0.02 SOL
/** The sponsor stops here, so it can always pay its own fees. */
export const SPONSOR_RESERVE_LAMPORTS = 200_000_000n; // 0.2 SOL
export const PER_IP_PER_HOUR = 3;
export const PER_HOUR = 30;
const HOUR_MS = 3_600_000;

export type FundingDecision =
  | { ok: true; lamports: bigint }
  | { ok: false; reason: 'already-funded' | 'has-sol' | 'ip-limit' | 'busy' | 'sponsor-empty' | 'not-devnet' };

export type FundingLedger = {
  /** Wallets this server has funded. */
  wallets: Set<string>;
  /** When each IP was last granted, newest last. */
  byIp: Map<string, number[]>;
  /** Every grant this server made, newest last. */
  all: number[];
};

export const newLedger = (): FundingLedger => ({ wallets: new Set(), byIp: new Map(), all: [] });

const recent = (times: number[] | undefined, now: number) => (times ?? []).filter((t) => now - t < HOUR_MS);

export function decideFunding(
  input: { wallet: string; ip: string; walletLamports: bigint; sponsorLamports: bigint; devnet: boolean; now: number },
  ledger: FundingLedger,
): FundingDecision {
  if (!input.devnet) return { ok: false, reason: 'not-devnet' };
  if (ledger.wallets.has(input.wallet)) return { ok: false, reason: 'already-funded' };
  if (input.walletLamports >= ENOUGH_LAMPORTS) return { ok: false, reason: 'has-sol' };
  if (recent(ledger.byIp.get(input.ip), input.now).length >= PER_IP_PER_HOUR) return { ok: false, reason: 'ip-limit' };
  if (recent(ledger.all, input.now).length >= PER_HOUR) return { ok: false, reason: 'busy' };
  if (input.sponsorLamports < SPONSOR_RESERVE_LAMPORTS + DEMO_GRANT_LAMPORTS) return { ok: false, reason: 'sponsor-empty' };
  return { ok: true, lamports: DEMO_GRANT_LAMPORTS };
}

/** Records a grant once its transaction was sent. */
export function recordGrant(ledger: FundingLedger, wallet: string, ip: string, now: number): void {
  ledger.wallets.add(wallet);
  ledger.byIp.set(ip, [...recent(ledger.byIp.get(ip), now), now]);
  ledger.all = [...recent(ledger.all, now), now];
  if (ledger.byIp.size > 5_000) ledger.byIp.delete(ledger.byIp.keys().next().value as string);
}

export const REASON_TEXT: Record<Exclude<FundingDecision, { ok: true }>['reason'], string> = {
  'already-funded': 'This demo wallet was already given SOL.',
  'has-sol': 'This wallet already has enough SOL for fees.',
  'ip-limit': 'Three demo wallets an hour from one connection. Try again later, or use your own wallet.',
  busy: 'Many demo wallets were funded in the last hour. Try again in a few minutes, or use your own wallet.',
  'sponsor-empty': 'The demo sponsor is out of devnet SOL. Use your own wallet with SOL from faucet.solana.com.',
  'not-devnet': 'Demo wallets only exist on devnet.',
};
