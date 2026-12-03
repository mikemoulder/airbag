// The crash test must agree with the program's backing rule: no price pays more than reserved.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { address } from '@solana/kit';

import { Direction, type Market } from './generated';
import { type Exposure, crashTest, exposureOf, payoutAt, worstCase } from './risk';

const SPOT = 6_800_000_000n; // $68.00 at exponent -8
const $ = (n: number) => BigInt(Math.round(n * 1e6));
const open = (level: number, direction: Direction, yes: number, no: number): Exposure => ({
  level: BigInt(Math.round(level * 1e8)),
  direction,
  yes: $(yes),
  no: $(no),
  owed: null,
});

const book: Exposure[] = [
  open(70, Direction.Up, 500, 40), // Yes-heavy above spot
  open(72, Direction.Up, 100, 900), // No-heavy further up
  open(65, Direction.Down, 800, 0), // crash cover
  open(60, Direction.Down, 2_000, 50), // deep crash cover, like Protect on a long
  { level: 6_900_000_000n, direction: Direction.Up, yes: 0n, no: 0n, owed: $(30) }, // touched, paying
];

test('a move touches every level on the way and no other', () => {
  // Down to $64: touches $65 (800), not $60 (No 50); up markets end untouched (No 40 + 900); plus 30 owed.
  assert.equal(payoutAt(book, 6_400_000_000n), $(800 + 50 + 40 + 900 + 30));
  // Down to $59: touches $65 and $60.
  assert.equal(payoutAt(book, 5_900_000_000n), $(800 + 2_000 + 40 + 900 + 30));
  // Up to $71: touches $70 only.
  assert.equal(payoutAt(book, 7_100_000_000n), $(500 + 900 + 0 + 50 + 30));
  // Staying at spot: every open market ends untouched.
  assert.equal(payoutAt(book, SPOT), $(40 + 900 + 0 + 50 + 30));
});

test('a level is touched at exactly its price, as Direction::is_touched says', () => {
  assert.equal(payoutAt([open(70, Direction.Up, 10, 1)], 7_000_000_000n), $(10));
  assert.equal(payoutAt([open(70, Direction.Up, 10, 1)], 6_999_999_999n), $(1));
});

test('no price pays more than the worst case the program reserves', () => {
  const moves = Array.from({ length: 201 }, (_, i) => (i - 100) * 50); // -50% to +50% in 0.5% steps
  const reserved = worstCase(book);
  assert.equal(reserved, $(500 + 900 + 800 + 2_000 + 30));
  for (const s of crashTest(book, SPOT, moves)) assert.ok(s.payout <= reserved, `${s.moveBps} bps pays ${s.payout}`);
});

test('random books never exceed their reserve at any price', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  for (let round = 0; round < 200; round++) {
    const markets: Exposure[] = Array.from({ length: 1 + Math.floor(rand() * 12) }, () => {
      const up = rand() < 0.5;
      const level = 68 * (up ? 1 + rand() * 0.4 : 1 - rand() * 0.4);
      return open(level, up ? Direction.Up : Direction.Down, rand() * 5_000, rand() * 5_000);
    });
    const reserved = worstCase(markets);
    for (const s of crashTest(markets, SPOT, [-6_000, -2_000, -500, 0, 500, 2_000, 6_000])) assert.ok(s.payout <= reserved);
  }
});

test('a market past its deadline no longer moves with the price, and a paid one drops out', () => {
  const key = address('11111111111111111111111111111111');
  const T0 = 1_800_000_000n;
  const m: Market = {
    discriminator: new Uint8Array(8),
    pool: key,
    asset: key,
    feedId: new Uint8Array(32),
    level: 7_000_000_000n,
    direction: Direction.Up,
    deadline: T0 + 3_600n,
    openedAt: T0,
    creator: key,
    yesShares: $(300),
    noShares: $(120),
    yesPremiums: 0n,
    noPremiums: 0n,
    reserved: $(300),
    marked: 0n,
    positions: 2,
    bump: 255,
    padding: new Uint8Array(32),
    status: { __kind: 'Open' },
  };
  const live = exposureOf(m, T0 + 3_600n)!; // at the deadline a touch still counts
  assert.equal(live.owed, null);
  assert.equal(payoutAt([live], 7_100_000_000n), $(300));
  assert.equal(payoutAt([live], 6_900_000_000n), $(120));
  const ended = exposureOf(m, T0 + 3_601n)!;
  assert.equal(ended.owed, $(300));
  assert.equal(payoutAt([ended], 6_900_000_000n), $(300));
  const paying = exposureOf({ ...m, status: { __kind: 'ResolvedNo', resolvedAt: T0 + 3_700n }, reserved: $(40) }, T0 + 4_000n)!;
  assert.equal(paying.owed, $(40));
  assert.equal(exposureOf({ ...m, status: { __kind: 'ResolvedNo', resolvedAt: T0 + 3_700n }, reserved: 0n }, T0 + 4_000n), null);
});
