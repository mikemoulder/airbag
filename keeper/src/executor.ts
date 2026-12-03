// Turns planned duties into transactions. It never sends the same duty twice at once,
// treats "someone else already did it" as success, backs off on real failures, and
// batches payouts so a resolved market pays everyone in a few transactions.

import type { Address, Instruction, TransactionSigner } from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import {
  AIRBAG_PROGRAM_ADDRESS,
  type AirbagAddresses,
  explainError,
  getPublicClaimInstruction,
  getPublicSettleNoInstruction,
  getPublicSettleTouchInstruction,
} from '@airbag/client';

import { dollars, log, seconds, short } from './log';
import type { Duty } from './planner';

export type Sender = (instructions: Instruction[]) => Promise<string>;

type ClaimDuty = Extract<Duty, { kind: 'claim' }>;

/**
 * Program errors that mean the duty is done or not due: another settler got there first,
 * the price moved before the proof landed, or the clock estimate ran a second early.
 */
const BENIGN = new Set([
  'MarketNotOpen',
  'NotTouched',
  'TouchOutsideWindow',
  'TooEarlyToResolve',
  'ClaimsNotOpen',
  'ChallengeClosed',
  'ProofNotEarlier',
]);
/** Anchor's AccountNotInitialized (3012): the position was already claimed and closed. */
const ALREADY_CLOSED = /AccountNotInitialized|custom program error: 0xbc4\b/;

/** Transactions by duty kind and outcome, positions closed by payouts, touch latencies. */
export type Stats = {
  sent: Record<Duty['kind'] | 'volatility', number>;
  ok: Record<Duty['kind'] | 'volatility', number>;
  skipped: Record<Duty['kind'] | 'volatility', number>;
  failed: Record<Duty['kind'] | 'volatility', number>;
  positionsClosed: number;
  /** Pyth publish time to keeper seeing it, and seeing it to the proof confirming. */
  touchLatencyMs: { detect: number; land: number; total: number }[];
};

const zero = () => ({ 'settle-touch': 0, 'settle-no': 0, claim: 0, volatility: 0 });

export class Executor {
  readonly stats: Stats = { sent: zero(), ok: zero(), skipped: zero(), failed: zero(), positionsClosed: 0, touchLatencyMs: [] };
  private readonly busy = new Set<string>();
  /** Keys that must not be retried before a time: done (until chain state catches up) or failing. */
  private readonly quiet = new Map<string, number>();
  private readonly failures = new Map<string, number>();

  constructor(
    private readonly d: {
      send: Sender;
      signer: TransactionSigner;
      addrs: AirbagAddresses;
      keeperUsdc: Address;
      claimBatch: number;
      /** How long a finished duty stays quiet: long enough for the next chain snapshot. */
      settledQuietMs: number;
    },
  ) {}

  dispatch(duties: Duty[]): void {
    const now = Date.now();
    const ready = (key: string) => !this.busy.has(key) && (this.quiet.get(key) ?? 0) <= now;
    const claims: ClaimDuty[] = [];
    for (const duty of duties) {
      // A touch is keyed by market and price, so a new price is new evidence even while an
      // earlier attempt on the same market is quiet. `market:` silences a settled market.
      if (!ready(duty.key) || (duty.kind !== 'claim' && !ready(`market:${duty.market}`))) continue;
      if (duty.kind === 'claim') claims.push(duty);
      else void this.guard([duty.key], () => this.settle(duty));
    }
    for (let i = 0; i < claims.length; i += this.d.claimBatch) {
      const group = claims.slice(i, i + this.d.claimBatch);
      void this.guard(group.map((c) => c.key), () => this.claim(group));
    }
  }

  private async guard(keys: string[], run: () => Promise<void>): Promise<void> {
    keys.forEach((k) => this.busy.add(k));
    try {
      await run();
    } finally {
      keys.forEach((k) => this.busy.delete(k));
    }
  }

  private done(key: string): void {
    this.failures.delete(key);
    this.quiet.set(key, Date.now() + this.d.settledQuietMs);
  }

  private failed(key: string): void {
    const n = (this.failures.get(key) ?? 0) + 1;
    this.failures.set(key, n);
    this.quiet.set(key, Date.now() + Math.min(5_000 * 2 ** (n - 1), 120_000));
  }

  /** Sends, then sorts the outcome into ok, skipped (benign) or failed. */
  private async attempt(kind: Duty['kind'] | 'volatility', instructions: Instruction[]) {
    this.stats.sent[kind] += 1;
    try {
      const signature = await this.d.send(instructions);
      this.stats.ok[kind] += 1;
      return { outcome: 'ok' as const, signature };
    } catch (error) {
      const e = explainError(error);
      const benign = (e.name && BENIGN.has(e.name)) || (e.logs ?? []).some((l) => ALREADY_CLOSED.test(l));
      if (benign) {
        this.stats.skipped[kind] += 1;
        return { outcome: 'skipped' as const, reason: e.name ?? 'already closed' };
      }
      this.stats.failed[kind] += 1;
      return { outcome: 'failed' as const, reason: e.name ? `${e.name}: ${e.message}` : e.message };
    }
  }

  private async settle(duty: Exclude<Duty, ClaimDuty>): Promise<void> {
    const a = this.d.addrs;
    const common = { pool: a.pool, market: duty.market, vault: a.vault, eventAuthority: a.eventAuthority, program: AIRBAG_PROGRAM_ADDRESS };
    const instruction =
      duty.kind === 'settle-touch'
        ? getPublicSettleTouchInstruction({
            ...common,
            prover: this.d.signer,
            asset: a.asset,
            priceUpdate: duty.price.account,
            proverUsdc: this.d.keeperUsdc,
          })
        : getPublicSettleNoInstruction({ ...common, settler: this.d.signer, settlerUsdc: this.d.keeperUsdc });

    const result = await this.attempt(duty.kind, [instruction]);
    if (result.outcome === 'failed') {
      this.failed(duty.key);
      log('error', `${duty.kind} ${short(duty.market)} failed: ${result.reason}`);
      return;
    }
    this.done(duty.key);
    if (result.outcome === 'skipped') {
      log('skip', `${duty.kind} ${short(duty.market)}: ${result.reason}`);
      return;
    }
    this.done(`market:${duty.market}`);
    if (duty.kind === 'settle-touch') {
      const p = duty.price;
      const landed = Date.now();
      const publishedMs = Number(p.publishTime) * 1000;
      const latency = { detect: p.seenAtMs - publishedMs, land: landed - p.seenAtMs, total: landed - publishedMs };
      this.stats.touchLatencyMs.push(latency);
      log(
        'TOUCH',
        `${short(duty.market)} proven with ${dollars(p.price)} (Pyth ${new Date(publishedMs).toISOString().slice(11, 19)}): ` +
          `seen after ${seconds(latency.detect)}, landed ${seconds(latency.land)} later · tx ${result.signature}`,
      );
    } else {
      log('expired', `${short(duty.market)} resolved No · tx ${result.signature}`);
    }
  }

  private async claimInstructions(c: ClaimDuty): Promise<Instruction[]> {
    const a = this.d.addrs;
    const [holderUsdc] = await findAssociatedTokenPda({ owner: c.holder, mint: a.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    return [
      // A holder who closed their USDC account still gets paid: the keeper recreates it.
      getCreateAssociatedTokenIdempotentInstruction({ payer: this.d.signer, ata: holderUsdc, owner: c.holder, mint: a.usdcMint }),
      getPublicClaimInstruction({
        claimer: this.d.signer,
        pool: a.pool,
        market: c.market,
        position: c.position,
        holder: c.holder,
        holderUsdc,
        vault: a.vault,
        eventAuthority: a.eventAuthority,
        program: AIRBAG_PROGRAM_ADDRESS,
      }),
    ];
  }

  private async claim(group: ClaimDuty[]): Promise<void> {
    const instructions = (await Promise.all(group.map((c) => this.claimInstructions(c)))).flat();
    const result = await this.attempt('claim', instructions);
    if (result.outcome === 'ok') {
      this.stats.positionsClosed += group.length;
      group.forEach((c) => this.done(c.key));
      log('paid', `${group.length} position${group.length > 1 ? 's' : ''} in ${short(group[0].market)} · tx ${result.signature}`);
      return;
    }
    if (group.length > 1) {
      // One bad claim must not hold up the rest: retry each on its own.
      log('retry', `${group.length} payouts in ${short(group[0].market)} (${result.reason}), one by one`);
      for (const c of group) await this.claim([c]);
      return;
    }
    const c = group[0];
    if (result.outcome === 'skipped') {
      this.done(c.key);
      log('skip', `claim ${short(c.position)}: ${result.reason}`);
    } else {
      this.failed(c.key);
      log('error', `claim ${short(c.position)} failed: ${result.reason}`);
    }
  }

  /** Volatility goes through the same send path and counts, outside the duty plan. */
  async setVolatility(instruction: Instruction, from: number, to: number): Promise<void> {
    const result = await this.attempt('volatility', [instruction]);
    if (result.outcome === 'ok') log('sigma', `${(from / 100).toFixed(1)}% -> ${(to / 100).toFixed(1)}% · tx ${result.signature}`);
    else log('error', `set volatility failed: ${result.reason}`);
  }
}
