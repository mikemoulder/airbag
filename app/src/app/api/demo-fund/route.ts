// Gives a demo wallet a little devnet SOL from the sponsor key, so a visitor can trade without
// installing a wallet: the policy (once per wallet, per-IP and hourly limits, a sponsor
// reserve) is in lib/demo-fund.ts; this route reads the chain, applies it and sends the
// transfer. It returns the signature without waiting: the wallet panel polls the balance.
//
// The sponsor key is devnet-only and lives outside the repo: DEMO_SPONSOR_SECRET (the JSON
// array a Solana keypair file holds, for a host such as Vercel) or DEMO_SPONSOR_KEYPAIR_PATH.

import 'server-only';

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

import {
  type KeyPairSigner,
  address,
  appendTransactionMessageInstruction,
  createKeyPairSignerFromBytes,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  isAddress,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';

import { DEVNET_GENESIS_HASH } from '@airbag/client';

import { REASON_TEXT, decideFunding, newLedger, recordGrant } from '@/lib/demo-fund';
import { serverRpc } from '@/lib/server-rpc';

export const dynamic = 'force-dynamic';

const ledger = newLedger();
let sponsor: Promise<KeyPairSigner | null> | null = null;
let devnet: Promise<boolean> | null = null;

function loadSponsor(): Promise<KeyPairSigner | null> {
  const fromEnv = process.env.DEMO_SPONSOR_SECRET;
  const path = process.env.DEMO_SPONSOR_KEYPAIR_PATH || `${homedir()}/.config/solana/airbag-demo-sponsor.json`;
  let bytes: number[];
  try {
    // A key file only on this machine; never part of the deployed bundle.
    bytes = JSON.parse(fromEnv || readFileSync(/* turbopackIgnore: true */ path, 'utf8')) as number[];
  } catch {
    return Promise.resolve(null);
  }
  if (!Array.isArray(bytes) || bytes.length !== 64) return Promise.resolve(null);
  return createKeyPairSignerFromBytes(Uint8Array.from(bytes));
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function POST(request: Request) {
  let wallet: string;
  try {
    wallet = String(((await request.json()) as { wallet?: unknown }).wallet ?? '');
  } catch {
    return json(400, { error: 'Send {"wallet": "<address>"}.' });
  }
  if (!isAddress(wallet)) return json(400, { error: 'That is not a Solana address.' });

  sponsor ??= loadSponsor();
  const signer = await sponsor;
  if (!signer) return json(503, { error: 'Demo wallets are off on this server: no sponsor key is configured.' });
  devnet ??= serverRpc
    .getGenesisHash()
    .send()
    .then((h) => h === DEVNET_GENESIS_HASH)
    .catch(() => {
      devnet = null; // ask again next time
      return false;
    });

  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local';
  try {
    const [isDevnet, walletBalance, sponsorBalance] = await Promise.all([
      devnet,
      serverRpc.getBalance(address(wallet)).send(),
      serverRpc.getBalance(signer.address).send(),
    ]);
    const now = Date.now();
    const decision = decideFunding(
      { wallet, ip, walletLamports: walletBalance.value, sponsorLamports: sponsorBalance.value, devnet: isDevnet, now },
      ledger,
    );
    if (!decision.ok) {
      const status = decision.reason === 'has-sol' || decision.reason === 'already-funded' ? 200 : 429;
      return json(status, { funded: false, reason: decision.reason, message: REASON_TEXT[decision.reason] });
    }

    const { value: blockhash } = await serverRpc.getLatestBlockhash().send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) =>
        appendTransactionMessageInstruction(
          getTransferSolInstruction({ source: signer, destination: address(wallet), amount: lamports(decision.lamports) }),
          m,
        ),
    );
    const signed = await signTransactionMessageWithSigners(message);
    await serverRpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64' }).send();
    recordGrant(ledger, wallet, ip, now);
    return json(200, { funded: true, lamports: decision.lamports.toString(), signature: getSignatureFromTransaction(signed) });
  } catch (error) {
    return json(502, { error: `Devnet did not take the transfer: ${error instanceof Error ? error.message : String(error)}` });
  }
}
