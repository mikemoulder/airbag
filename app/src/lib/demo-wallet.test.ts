import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createKeyPairFromPrivateKeyBytes,
  createNoopSigner,
  createTransactionMessage,
  getAddressEncoder,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';

import { signWire } from './demo-wallet';

async function wireFor(payer: Parameters<typeof createNoopSigner>[0], version: 0 | 'legacy') {
  const message = pipe(
    createTransactionMessage({ version }),
    (m) => setTransactionMessageFeePayerSigner(createNoopSigner(payer), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash('11111111111111111111111111111111'), lastValidBlockHeight: 1n }, m),
    (m) =>
      appendTransactionMessageInstruction(
        getTransferSolInstruction({ source: createNoopSigner(payer), destination: address('AfHJnPd71koRY7xQMmf6kxp6suidq2NkZkXepGTVy8rg'), amount: lamports(1n) }),
        m,
      ),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

test('the demo wallet fills its own signature slot with a valid Ed25519 signature, legacy and v0', async () => {
  const pair = await createKeyPairFromPrivateKeyBytes(new Uint8Array(32).fill(7));
  const me = await getAddressFromPublicKey(pair.publicKey);
  const publicKey = new Uint8Array(getAddressEncoder().encode(me));
  for (const version of [0, 'legacy'] as const) {
    const wire = await wireFor(me, version);
    const signed = await signWire(wire, publicKey, pair.privateKey);
    const tx = getTransactionDecoder().decode(signed);
    const signature = tx.signatures[me];
    assert.ok(signature, `${version}: slot filled`);
    assert.ok(await verifySignature(pair.publicKey, signature, tx.messageBytes), `${version}: signature verifies`);
    assert.deepEqual(signed.subarray(signed.length - tx.messageBytes.length), wire.subarray(wire.length - tx.messageBytes.length));
  }
});

test('the demo wallet refuses a transaction that is not addressed to it', async () => {
  const pair = await createKeyPairFromPrivateKeyBytes(new Uint8Array(32).fill(7));
  const me = await getAddressFromPublicKey(pair.publicKey);
  const someoneElse = address('AfHJnPd71koRY7xQMmf6kxp6suidq2NkZkXepGTVy8rg');
  const wire = await wireFor(someoneElse, 0);
  await assert.rejects(signWire(wire, new Uint8Array(getAddressEncoder().encode(me)), pair.privateKey), /does not ask the demo wallet/);
});
