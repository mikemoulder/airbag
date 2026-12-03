// The mirrored rules must agree with the program on the cases the LiteSVM tests pin.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { address } from '@solana/kit';

import { type PythPrice, SOL_USD_FEED_HEX, SOL_USD_FEED_ID } from './airbag';
import { Direction, type Market } from './generated';
import { canCorrectTouch, canResolveNo, claimsOpenAt, touchRejection } from './rules';

const T0 = 1_800_000_000n;
const key = address('11111111111111111111111111111111');

function market(over: Partial<Market> = {}): Market {
  return {
    discriminator: new Uint8Array(8),
    pool: key,
    asset: key,
    feedId: SOL_USD_FEED_ID,
    level: 15_100_000_000n, // $151
    direction: Direction.Up,
    deadline: T0 + 3_600n,
    openedAt: T0,
    creator: key,
    yesShares: 0n,
    noShares: 0n,
    yesPremiums: 0n,
    noPremiums: 0n,
    reserved: 0n,
    marked: 0n,
    positions: 0,
    bump: 255,
    padding: new Uint8Array(32),
    status: { __kind: 'Open' },
    ...over,
  };
}

function price(over: Partial<PythPrice> = {}): PythPrice {
  return {
    feedId: SOL_USD_FEED_HEX,
    price: 15_100_000_000n,
    conf: 7_500_000n,
    exponent: -8,
    publishTime: T0 + 60n,
    fullyVerified: true,
    ...over,
  };
}

test('a price at the level inside the window proves the touch', () => {
  assert.equal(touchRejection(market(), price(), -8, 100), null);
  assert.equal(touchRejection(market({ direction: Direction.Down, level: 14_900_000_000n }), price({ price: 14_900_000_000n }), -8, 100), null);
});

test('each program check has its rejection', () => {
  assert.equal(touchRejection(market(), price({ price: 15_099_999_999n }), -8, 100), 'not-touched');
  assert.equal(touchRejection(market(), price({ publishTime: T0 - 1n }), -8, 100), 'outside-window');
  assert.equal(touchRejection(market(), price({ publishTime: T0 + 3_601n }), -8, 100), 'outside-window');
  assert.equal(touchRejection(market(), price({ fullyVerified: false }), -8, 100), 'not-fully-verified');
  assert.equal(touchRejection(market(), price({ feedId: '00'.repeat(32) }), -8, 100), 'wrong-feed');
  assert.equal(touchRejection(market(), price({ exponent: -6 }), -8, 100), 'wrong-exponent');
  // conf exactly 1% passes, one unit more fails (conf * 10_000 <= price * max_conf_bps).
  assert.equal(touchRejection(market(), price({ conf: 151_000_000n }), -8, 100), null);
  assert.equal(touchRejection(market(), price({ conf: 151_000_001n }), -8, 100), 'confidence-too-wide');
  assert.equal(touchRejection(market({ status: { __kind: 'ResolvedNo', resolvedAt: T0 } }), price(), -8, 100), 'not-open');
});

test('claims open after the challenge for Yes and at once for No', () => {
  const yes = { __kind: 'ResolvedYes' as const, touchTime: T0 + 60n, price: 1n, conf: 1n, prover: key, resolvedAt: T0 + 70n };
  assert.equal(claimsOpenAt(yes, 30), T0 + 100n);
  assert.equal(claimsOpenAt({ __kind: 'ResolvedNo', resolvedAt: T0 + 5n }, 30), T0 + 5n);
  assert.equal(claimsOpenAt({ __kind: 'Open' }, 30), null);
});

test('No resolves only strictly after deadline plus grace', () => {
  assert.equal(canResolveNo(market(), T0 + 3_600n + 120n, 120), false);
  assert.equal(canResolveNo(market(), T0 + 3_600n + 121n, 120), true);
});

test('only an earlier touch inside the challenge window corrects a proof', () => {
  const resolved = market({
    status: { __kind: 'ResolvedYes', touchTime: T0 + 60n, price: 1n, conf: 1n, prover: key, resolvedAt: T0 + 70n },
  });
  assert.equal(canCorrectTouch(resolved, price({ publishTime: T0 + 30n }), -8, 100, T0 + 80n, 30), true);
  assert.equal(canCorrectTouch(resolved, price({ publishTime: T0 + 60n }), -8, 100, T0 + 80n, 30), false);
  assert.equal(canCorrectTouch(resolved, price({ publishTime: T0 + 30n }), -8, 100, T0 + 100n, 30), false);
});
