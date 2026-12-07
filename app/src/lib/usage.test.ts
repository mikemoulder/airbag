import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { type DecodedEvent, Side } from '@airbag/client';

import { type UsageItem, usageOf } from './usage';

const A = 'AfHJnPd71koRY7xQMmf6kxp6suidq2NkZkXepGTVy8rg';
const B = 'CqHYFV2K8fU39ZH4zbGRBoEhYna2hWTu72Y3sVZX3Ru5';
let n = 0;
const item = (event: { name: string; data: Record<string, unknown> }, blockTime: number, signature = `sig${++n}`): UsageItem => ({
  signature,
  blockTime,
  event: event as unknown as DecodedEvent,
});
const bought = (holder: string, side: number, cost: bigint, seq: bigint) => ({ name: 'Bought', data: { holder, side, cost, seq } });

test('counts buyers once, sums what was traded and paid, and spans the time', () => {
  const u = usageOf([
    item({ name: 'MarketCreated', data: { seq: 1n } }, 100, 's1'),
    item(bought(A, Side.Yes, 25_000_000n, 2n), 100, 's1'),
    item(bought(A, Side.No, 5_000_000n, 3n), 200),
    item(bought(B, Side.Yes, 1_000_000n, 4n), 300),
    item({ name: 'TouchProven', data: { seq: 5n } }, 400),
    item({ name: 'Claimed', data: { paid: 80_000_000n, seq: 6n } }, 450),
    item({ name: 'LiquidityAdded', data: { provider: B, seq: 7n } }, 50),
  ]);
  assert.equal(u.traders, 2);
  assert.equal(u.buys, 3);
  assert.equal(u.yesBuys, 2);
  assert.equal(u.traded, 31_000_000n);
  assert.equal(u.marketsOpened, 1);
  assert.equal(u.touchesProven, 1);
  assert.equal(u.claims, 1);
  assert.equal(u.paidOut, 80_000_000n);
  assert.equal(u.liquidityProviders, 1);
  assert.equal(u.transactions, 6, 'two events in one transaction count once');
  assert.deepEqual([u.firstTime, u.lastTime], [50, 450]);
  assert.deepEqual([u.events, u.firstSeq, u.lastSeq, u.missing], [7, 1n, 7n, 0]);
});

test('a gap in the sequence numbers is reported, so a missed event cannot pass as complete', () => {
  const u = usageOf([item(bought(A, Side.Yes, 1n, 10n), 1), item(bought(A, Side.Yes, 1n, 13n), 2)]);
  assert.equal(u.missing, 2);
  assert.equal(usageOf([]).missing, 0);
  assert.equal(usageOf([]).firstSeq, null);
});
