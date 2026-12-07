'use client';

// The demo wallet: a key made and kept in this browser, offered to the app through the
// Wallet Standard like any installed wallet, so the board, Protect, the faucet and every
// receipt work with it unchanged. It exists so a visitor can trade in seconds without
// installing anything. It signs without asking, holds devnet test money only, and the
// server sends it a little devnet SOL for fees once (app/api/demo-fund).
//
// Signing: the app hands over the wire transaction (signature count, signature slots, then
// the message). The wallet finds its own key among the message's required signers, signs
// the message bytes with Kit's Ed25519 signBytes and fills its slot.

import { createKeyPairFromPrivateKeyBytes, getAddressEncoder, getAddressFromPublicKey, signBytes } from '@solana/kit';

export const DEMO_WALLET_NAME = 'Airbag demo wallet';
export const DEMO_FUNDED_EVENT = 'airbag:demo-funded';
const SEED_KEY = 'airbag:demo-wallet-seed';
const CHAINS = ['solana:devnet'] as const;
const ICON =
  'data:image/svg+xml;base64,' +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#FFD84A"/><path d="M7 9.5h10M7 14.5h6" stroke="#101418" stroke-width="2" stroke-linecap="round"/></svg>',
  );

export type DemoFundResult = { funded: boolean; message?: string; error?: string; signature?: string };

function seed(): Uint8Array {
  const saved = localStorage.getItem(SEED_KEY);
  if (saved) {
    const bytes = Uint8Array.from(atob(saved), (c) => c.charCodeAt(0));
    if (bytes.length === 32) return bytes;
  }
  const fresh = crypto.getRandomValues(new Uint8Array(32));
  localStorage.setItem(SEED_KEY, btoa(String.fromCharCode(...fresh)));
  return fresh;
}

/** Reads a compact-u16 length at `at`: [value, bytes used]. */
function shortVec(b: Uint8Array, at: number): [number, number] {
  let value = 0;
  for (let size = 0; size < 3; size++) {
    const x = b[at + size];
    value |= (x & 0x7f) << (7 * size);
    if (!(x & 0x80)) return [value, size + 1];
  }
  throw new Error('malformed transaction');
}

/** Signs a legacy or v0 wire transaction in the slot that belongs to `publicKey`. */
export async function signWire(wire: Uint8Array, publicKey: Uint8Array, privateKey: CryptoKey): Promise<Uint8Array> {
  const [count, n] = shortVec(wire, 0);
  const message = wire.subarray(n + 64 * count);
  const versioned = (message[0] & 0x80) !== 0;
  if (versioned && (message[0] & 0x7f) !== 0) throw new Error('The demo wallet signs legacy and v0 transactions only');
  let at = versioned ? 1 : 0;
  const required = message[at];
  at += 3;
  const [keys, k] = shortVec(message, at);
  at += k;
  for (let i = 0; i < Math.min(required, keys, count); i++) {
    const key = message.subarray(at + 32 * i, at + 32 * i + 32);
    if (key.every((x, j) => x === publicKey[j])) {
      const out = wire.slice();
      out.set(await signBytes(privateKey, message), n + 64 * i);
      return out;
    }
  }
  throw new Error('This transaction does not ask the demo wallet to sign');
}

let registered = false;

/** Offers the demo wallet to the page. Safe to call more than once. */
export async function registerDemoWallet(): Promise<void> {
  if (registered || typeof window === 'undefined' || !crypto?.subtle) return;
  registered = true;
  const pair = await createKeyPairFromPrivateKeyBytes(seed());
  const address = await getAddressFromPublicKey(pair.publicKey);
  const publicKey = new Uint8Array(getAddressEncoder().encode(address));
  const account = Object.freeze({ address, publicKey, chains: CHAINS, features: ['solana:signTransaction'] as const, label: 'Demo' });

  let accounts: (typeof account)[] = [];
  const listeners = new Set<(change: { accounts: (typeof account)[] }) => void>();
  const changed = () => listeners.forEach((f) => f({ accounts }));

  const fund = async () => {
    try {
      const res = await fetch('/api/demo-fund', { method: 'POST', body: JSON.stringify({ wallet: address }) });
      const body = (await res.json()) as DemoFundResult;
      window.dispatchEvent(new CustomEvent<DemoFundResult>(DEMO_FUNDED_EVENT, { detail: body }));
    } catch {
      window.dispatchEvent(
        new CustomEvent<DemoFundResult>(DEMO_FUNDED_EVENT, { detail: { funded: false, error: 'The server did not answer. Reload to try again.' } }),
      );
    }
  };

  const wallet = {
    version: '1.0.0' as const,
    name: DEMO_WALLET_NAME,
    icon: ICON as `data:image/svg+xml;base64,${string}`,
    chains: CHAINS,
    get accounts() {
      return accounts;
    },
    features: {
      'standard:connect': {
        version: '1.0.0',
        connect: async () => {
          accounts = [account];
          changed();
          void fund();
          return { accounts };
        },
      },
      'standard:disconnect': {
        version: '1.0.0',
        disconnect: async () => {
          accounts = [];
          changed();
        },
      },
      'standard:events': {
        version: '1.0.0',
        on: (event: string, f: (change: { accounts: (typeof account)[] }) => void) => {
          if (event !== 'change') return () => {};
          listeners.add(f);
          return () => listeners.delete(f);
        },
      },
      'solana:signTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: ['legacy', 0],
        signTransaction: (...inputs: { transaction: Uint8Array }[]) =>
          Promise.all(inputs.map(async ({ transaction }) => ({ signedTransaction: await signWire(transaction, publicKey, pair.privateKey) }))),
      },
    },
  };

  const register = (api: { register: (w: unknown) => unknown }) => api.register(wallet);
  window.addEventListener('wallet-standard:app-ready', (e) => register((e as CustomEvent).detail));
  window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
}
