import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type RpcTransport, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from '@solana/kit';

import { isRateLimited, retryRateLimits } from './rpc-retry.ts';

const httpError = (statusCode: number, retryAfter?: string) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(retryAfter === undefined ? {} : { 'retry-after': retryAfter }),
    message: statusCode === 429 ? 'Too Many Requests' : 'Internal Server Error',
    statusCode,
  });

/** A transport that fails with each error in turn, then answers `{ ok: true }`. */
function scripted(failures: unknown[]) {
  let calls = 0;
  const transport = (async () => {
    calls++;
    if (calls <= failures.length) throw failures[calls - 1];
    return { jsonrpc: '2.0', id: 1, result: { ok: true } };
  }) as unknown as RpcTransport;
  return { transport, calls: () => calls };
}

const payload = { payload: { jsonrpc: '2.0', id: 1, method: 'getSlot', params: [] } };
const instant = { delaysMs: [0, 0, 0] };

test('a 429 is retried until the node answers', async () => {
  const node = scripted([httpError(429), httpError(429)]);
  const got = await retryRateLimits(node.transport, instant)(payload);
  assert.deepEqual(got, { jsonrpc: '2.0', id: 1, result: { ok: true } });
  assert.equal(node.calls(), 3);
});

test('other failures reach the caller at once', async () => {
  const node = scripted([httpError(500)]);
  await assert.rejects(retryRateLimits(node.transport, instant)(payload), (e) => e instanceof SolanaError);
  assert.equal(node.calls(), 1);
});

test('after the last backoff step the 429 reaches the caller', async () => {
  const node = scripted([httpError(429), httpError(429), httpError(429), httpError(429)]);
  await assert.rejects(retryRateLimits(node.transport, instant)(payload), (e) => isRateLimited(e));
  assert.equal(node.calls(), 4);
});

test("the node's Retry-After replaces the backoff, and every wait is capped", async () => {
  // A minute of backoff would time the test out; Retry-After: 0 replaces it.
  const asked = scripted([httpError(429, '0')]);
  await retryRateLimits(asked.transport, { delaysMs: [60_000] })(payload);
  assert.equal(asked.calls(), 2);
  // A node asking for two minutes is waited on for at most the cap.
  const greedy = scripted([httpError(429, '120')]);
  const started = Date.now();
  await retryRateLimits(greedy.transport, { delaysMs: [0], maxWaitMs: 20 })(payload);
  assert.ok(Date.now() - started < 1_000);
});

test('an aborted request is not retried', async () => {
  const node = scripted([httpError(429)]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(retryRateLimits(node.transport, instant)({ ...payload, signal: controller.signal }));
  assert.equal(node.calls(), 1);
});

test('rate limits are recognized by status, not by wording', () => {
  assert.equal(isRateLimited(httpError(429)), true);
  assert.equal(isRateLimited(httpError(503)), false);
  assert.equal(isRateLimited(new Error('HTTP error (429): Too Many Requests')), true);
  assert.equal(isRateLimited(new Error('could not generate the quote')), false);
});
