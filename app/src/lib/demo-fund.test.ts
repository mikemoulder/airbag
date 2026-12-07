import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  DEMO_GRANT_LAMPORTS,
  ENOUGH_LAMPORTS,
  PER_HOUR,
  PER_IP_PER_HOUR,
  SPONSOR_RESERVE_LAMPORTS,
  decideFunding,
  newLedger,
  recordGrant,
} from './demo-fund';

const base = { wallet: 'w1', ip: '1.2.3.4', walletLamports: 0n, sponsorLamports: 1_500_000_000n, devnet: true, now: 1_000_000 };

test('a new empty wallet on devnet gets one grant, and only one', () => {
  const ledger = newLedger();
  assert.deepEqual(decideFunding(base, ledger), { ok: true, lamports: DEMO_GRANT_LAMPORTS });
  recordGrant(ledger, 'w1', base.ip, base.now);
  assert.deepEqual(decideFunding(base, ledger), { ok: false, reason: 'already-funded' });
});

test('no grant off devnet, to a wallet that has SOL, or past the sponsor reserve', () => {
  const ledger = newLedger();
  assert.deepEqual(decideFunding({ ...base, devnet: false }, ledger), { ok: false, reason: 'not-devnet' });
  assert.deepEqual(decideFunding({ ...base, walletLamports: ENOUGH_LAMPORTS }, ledger), { ok: false, reason: 'has-sol' });
  assert.equal(decideFunding({ ...base, walletLamports: ENOUGH_LAMPORTS - 1n }, ledger).ok, true);
  const atReserve = SPONSOR_RESERVE_LAMPORTS + DEMO_GRANT_LAMPORTS;
  assert.deepEqual(decideFunding({ ...base, sponsorLamports: atReserve - 1n }, ledger), { ok: false, reason: 'sponsor-empty' });
  assert.equal(decideFunding({ ...base, sponsorLamports: atReserve }, ledger).ok, true);
});

test('one connection gets a few wallets an hour, and the server a few dozen', () => {
  const ledger = newLedger();
  for (let i = 0; i < PER_IP_PER_HOUR; i++) recordGrant(ledger, `a${i}`, base.ip, base.now + i);
  assert.deepEqual(decideFunding({ ...base, now: base.now + 10 }, ledger), { ok: false, reason: 'ip-limit' });
  // an hour later the same connection may fund again
  assert.equal(decideFunding({ ...base, now: base.now + 3_600_001 + PER_IP_PER_HOUR }, ledger).ok, true);

  const busy = newLedger();
  for (let i = 0; i < PER_HOUR; i++) recordGrant(busy, `b${i}`, `10.0.0.${i}`, base.now + i);
  assert.deepEqual(decideFunding({ ...base, ip: '9.9.9.9', now: base.now + 100 }, busy), { ok: false, reason: 'busy' });
});
