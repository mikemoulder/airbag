// Drives the web app's buy path in a real browser on devnet, the way a trader does it:
// connect a Wallet Standard wallet, take test USDC from the faucet, pick a quote on the
// board (or, with --page protect, the cover for a public Phoenix trader's position) and
// buy it, then open the receipt. The wallet is a test wallet registered in the
// page through the Wallet Standard protocol. It signs with solana:signTransaction only and
// declares legacy and v0 support, as most wallets do today, so the app takes its v0 path.
// The app itself is untouched: it discovers, plans, sends and confirms exactly as it does
// for Phantom, Solflare or Backpack.
//
//   npm run e2e:browser -- [--base http://localhost:3000] [--deadline 7d] [--side yes|no]
//   npm run e2e:browser -- --page protect
//   npm run e2e:browser -- --reject    the wallet declines the buy; the app must say so
//   npm run e2e:browser -- --demo      a first visit with no wallet at all: one click on "Use a
//                                      demo wallet", the server funds it, the app claims test
//                                      USDC by itself, then the buy (the test key is not used)
//
// Needs the app running (npm run app) and Chrome (CHROME_PATH, or a standard install).
// The test key (BROWSER_TEST_KEYPAIR_PATH, default ~/.config/solana/airbag-browser-test.json)
// is created on the first run, outside the repo, and needs about 0.1 devnet SOL for fees
// and account deposits; the script prints its address when it is short. Devnet only.

import { type ChildProcess, spawn } from 'node:child_process';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

import { getAddressDecoder } from '@solana/kit';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);
const home = (p: string) => (p.startsWith('~/') ? `${homedir()}${p.slice(1)}` : p);

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = flag('base', 'http://localhost:3000').replace(/\/$/, '');
const DEADLINE = flag('deadline', '7d');
const SIDE = flag('side', 'yes') === 'no' ? 'No' : 'Yes';
const PROTECT = flag('page', 'markets') === 'protect';
const REJECT = args.includes('--reject');
const DEMO = args.includes('--demo');
const RPC = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const KEY_PATH = home(process.env.BROWSER_TEST_KEYPAIR_PATH || '~/.config/solana/airbag-browser-test.json');
const WALLET_NAME = 'Airbag Browser Test';
const MIN_LAMPORTS = 50_000_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const log = (line: string) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)} s  ${line}`);

// ---------------------------------------------------------------- the test key
// Solana CLI format: 64 bytes, the Ed25519 seed then the public key.
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function publicKeyOf(seed: Buffer): Buffer {
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return Buffer.from(spki.subarray(spki.length - 32));
}

function loadOrCreateKey(): { seed: Buffer; publicKey: Buffer } {
  if (!existsSync(KEY_PATH)) {
    const seed = randomBytes(32);
    mkdirSync(path.dirname(KEY_PATH), { recursive: true });
    writeFileSync(KEY_PATH, JSON.stringify([...seed, ...publicKeyOf(seed)]), { mode: 0o600 });
    console.log(`created a devnet test key at ${KEY_PATH}`);
  }
  const bytes = Buffer.from(JSON.parse(readFileSync(KEY_PATH, 'utf8')) as number[]);
  if (bytes.length !== 64) throw new Error(`${KEY_PATH} is not a 64-byte Solana keypair`);
  const seed = bytes.subarray(0, 32);
  const publicKey = publicKeyOf(seed);
  if (!publicKey.equals(bytes.subarray(32))) throw new Error(`${KEY_PATH}: its public key does not match its secret`);
  return { seed, publicKey };
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error || body.result === undefined) throw new Error(`${method}: ${body.error?.message ?? 'no result'}`);
  return body.result;
}

// ---------------------------------------------------------------- the wallet, in the page
// Plain JavaScript, injected before any of the app's scripts run. It parses the wire
// transaction the app hands it (signature count, signature slots, then the message),
// finds its own key among the message's required signers, signs the message bytes with
// WebCrypto Ed25519 and returns the transaction with that slot filled.
function walletScript(pkcs8: Buffer, publicKey: Buffer, address: string): string {
  return `(() => {
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = crypto.subtle.importKey('pkcs8', bytes(${JSON.stringify(pkcs8.toString('base64'))}), { name: 'Ed25519' }, false, ['sign']);
  const publicKey = bytes(${JSON.stringify(publicKey.toString('base64'))});
  const chains = ['solana:devnet'];
  const account = Object.freeze({ address: ${JSON.stringify(address)}, publicKey, chains, features: ['solana:signTransaction'], label: 'Browser test' });
  const shortVec = (b, at) => { let value = 0, size = 0; for (;;) { const x = b[at + size]; value |= (x & 0x7f) << (7 * size); size += 1; if (!(x & 0x80)) return [value, size]; } };
  window.__airbagWallet = { signed: 0, versions: [], reject: false };
  async function sign(wire) {
    if (window.__airbagWallet.reject) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
    const [count, n] = shortVec(wire, 0);
    const message = wire.subarray(n + 64 * count);
    const versioned = (message[0] & 0x80) !== 0;
    window.__airbagWallet.versions.push(versioned ? message[0] & 0x7f : 'legacy');
    let at = versioned ? 1 : 0;
    const required = message[at];
    at += 3;
    const [keys, k] = shortVec(message, at);
    at += k;
    let slot = -1;
    for (let i = 0; i < Math.min(required, keys, count); i++) {
      if (message.subarray(at + 32 * i, at + 32 * i + 32).every((x, j) => x === publicKey[j])) { slot = i; break; }
    }
    if (slot < 0) throw new Error('The transaction does not ask this wallet to sign');
    const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', await key, message));
    const out = wire.slice();
    out.set(signature, n + 64 * slot);
    window.__airbagWallet.signed += 1;
    return out;
  }
  let accounts = [];
  const listeners = new Set();
  const changed = () => listeners.forEach((f) => f({ accounts }));
  const wallet = {
    version: '1.0.0',
    name: ${JSON.stringify(WALLET_NAME)},
    icon: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" rx="2" fill="#111"/></svg>'),
    chains,
    get accounts() { return accounts; },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { accounts = [account]; changed(); return { accounts }; } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { accounts = []; changed(); } },
      'standard:events': { version: '1.0.0', on: (event, f) => { if (event !== 'change') return () => {}; listeners.add(f); return () => listeners.delete(f); } },
      'solana:signTransaction': {
        version: '1.0.0',
        supportedTransactionVersions: ['legacy', 0],
        signTransaction: (...inputs) => Promise.all(inputs.map(async ({ transaction }) => ({ signedTransaction: await sign(transaction) }))),
      },
    },
  };
  const register = (api) => api.register(wallet);
  window.addEventListener('wallet-standard:app-ready', (e) => register(e.detail));
  window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
})();`;
}

// ---------------------------------------------------------------- Chrome over DevTools
function findChrome(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const found = candidates.find((p): p is string => !!p && existsSync(p));
  if (!found) throw new Error('No Chrome found: set CHROME_PATH');
  return found;
}

type Cdp = (method: string, params?: Record<string, unknown>) => Promise<Record<string, any>>;

async function openPage(chrome: ChildProcess, profile: string, problems: string[]): Promise<{ cdp: Cdp; close: () => void }> {
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 150 && !port; i++) {
    await sleep(100);
    if (existsSync(portFile)) port = Number.parseInt(readFileSync(portFile, 'utf8'), 10) || 0;
  }
  if (!port) throw new Error('Chrome did not start');
  const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map<number, (m: any) => void>();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)!(m);
      pending.delete(m.id);
    } else if (m.method === 'Runtime.exceptionThrown') {
      problems.push(`page exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`.split('\n')[0]);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      problems.push(`console error: ${m.params.args.map((a: any) => a.value ?? a.description ?? '').join(' ')}`.slice(0, 300));
    }
  });
  const raw = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<any>((resolve) => {
      const i = ++id;
      pending.set(i, resolve);
      ws.send(JSON.stringify({ id: i, method, params, sessionId }));
    });
  const { result: target } = await raw('Target.createTarget', { url: 'about:blank' });
  const { result: session } = await raw('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const cdp: Cdp = async (method, params = {}) => {
    const r = await raw(method, params, session.sessionId);
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  const close = () => {
    try {
      ws.close();
    } catch {
      // already closed
    }
    if (chrome.exitCode === null) chrome.kill();
  };
  return { cdp, close };
}

// ---------------------------------------------------------------- the run
const { seed, publicKey } = loadOrCreateKey();
let address = getAddressDecoder().decode(publicKey);
if (DEMO) {
  log(`a fresh browser with no wallet installed; app at ${BASE}`);
} else {
  const { value: lamports } = await rpc<{ value: number }>('getBalance', [address, { commitment: 'confirmed' }]);
  if (lamports < MIN_LAMPORTS) {
    console.log(`The test wallet ${address} has ${lamports / 1e9} devnet SOL. Send it about 0.1 and run again.`);
    process.exit(1);
  }
  log(`test wallet ${address}, ${(lamports / 1e9).toFixed(3)} devnet SOL; app at ${BASE}`);
}

const profile = mkdtempSync(path.join(tmpdir(), 'airbag-browser-'));
const chrome = spawn(
  findChrome(),
  ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1440,900',
    'about:blank'],
  { stdio: 'ignore' },
);
const problems: string[] = [];
const { cdp, close } = await openPage(chrome, profile, problems);

const evaluate = async <T>(expression: string): Promise<T> => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value as T;
};
async function waitFor<T>(what: string, expression: string, timeoutMs = 30_000): Promise<NonNullable<T>> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await evaluate<T>(expression).catch(() => null);
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs / 1000} s waiting for ${what}`);
    await sleep(250);
  }
}
const click = (what: string, element: string) =>
  waitFor<boolean>(what, `(() => { const el = ${element}; if (!el || el.disabled) return false; el.click(); return true; })()`);
const signatureIn = (href: string) => href.match(/\/tx\/([1-9A-HJ-NP-Za-km-z]{64,88})/)?.[1] ?? null;

let exitCode = 0;
try {
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  if (!DEMO) {
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: walletScript(Buffer.concat([PKCS8_ED25519_PREFIX, seed]), publicKey, address),
    });
  }
  await cdp('Page.navigate', { url: `${BASE}${PROTECT ? '/protect' : '/'}` });
  await waitFor('the page', `document.querySelector('.wallet__button') !== null`, 60_000);
  log(`${PROTECT ? 'Protect' : 'Markets'} loaded`);

  await click('the wallet button', `document.querySelector('.wallet__button')`);
  if (DEMO) {
    await click('the demo wallet button', `[...document.querySelectorAll('.wallet__demo button')].find((b) => b.textContent.includes('demo wallet'))`);
  } else {
    await click(
      'the test wallet in the wallet list',
      `[...document.querySelectorAll('.wallet__choice')].find((b) => b.textContent.includes(${JSON.stringify(WALLET_NAME)}))`,
    );
  }
  // Choosing a wallet closes the panel; the nav shows a dot once it is connected.
  await waitFor('the wallet to connect', `document.querySelector('.wallet__button .wallet__dot') !== null`);
  await click('the wallet button', `document.querySelector('.wallet__button')`);
  if (DEMO) {
    address = await waitFor<string>('the demo address', `document.querySelector('.wallet__address')?.textContent || null`);
    log(`connected the demo wallet ${address}`);
    // No click from here: the server sends devnet SOL, then the app claims test USDC itself.
    const ready = await waitFor<string>(
      'devnet SOL and test USDC to arrive',
      `(() => { const p = document.querySelector('.wallet__panel'); const err = p?.querySelector('.wallet__error'); if (err) return 'error:' + err.textContent;
        const dd = (label) => [...(p?.querySelectorAll('.wallet__balances div') ?? [])].find((x) => x.textContent.includes(label))?.querySelector('dd')?.textContent ?? '';
        const usdc = Number(dd('Test USDC').replace(/[$,]/g, '')); return usdc >= 200 ? dd('SOL for fees') + ' SOL, ' + dd('Test USDC') + ' USDC' : null; })()`,
      120_000,
    );
    if (ready.startsWith('error:')) throw new Error(`the demo wallet was not funded: ${ready.slice(6)}`);
    log(`funded with no clicks: ${ready}`);
  } else {
    await waitFor('the connected address', `document.querySelector('.wallet__address')?.textContent === ${JSON.stringify(address)}`);
    log('connected through Wallet Standard');
  }

  const usdcText = await waitFor<string>(
    'the USDC balance',
    `(() => { const d = [...document.querySelectorAll('.wallet__balances div')].find((x) => x.textContent.includes('Test USDC'))?.querySelector('dd'); return d && d.textContent !== '…' ? d.textContent : null; })()`,
  );
  const usdc = Number(usdcText.replace(/[$,]/g, ''));
  if (!(usdc >= 200)) {
    await click(
      'the faucet button',
      `[...document.querySelectorAll('.wallet__actions button')].find((b) => b.textContent.includes('test USDC'))`,
    );
    const href = await waitFor<string>(
      'the faucet transaction',
      `(() => { const p = document.querySelector('.wallet__panel'); const err = p?.querySelector('.wallet__error'); if (err) return 'error:' + err.textContent; return [...(p?.querySelectorAll('a') ?? [])].find((a) => a.textContent.includes('View transaction'))?.href ?? null; })()`,
      90_000,
    );
    if (href.startsWith('error:')) throw new Error(`faucet failed: ${href.slice(6)}`);
    log(`faucet sent $1,000 test USDC: ${signatureIn(href)}`);
  } else {
    log(`wallet holds ${usdcText} test USDC, no faucet needed`);
  }
  await click('the wallet button', `document.querySelector('.wallet__button')`);

  if (PROTECT) {
    // A public sample trader with something to cover: Protect reads each one's positions from
    // Phoenix and the liquidation prices from Hawkeye, then offers cover at that level. Live
    // positions change (a sample may close its trade or add margin), so try each in turn.
    const coverTitle = `[...document.querySelectorAll('.ticket__title')].map((t) => t.textContent.trim()).find((t) => /^Pays \\$[0-9]/.test(t)) ?? null`;
    const samples = await waitFor<number>('the sample traders', `document.querySelectorAll('.chip-btn.mono').length || null`);
    let cover: string | null = null;
    for (let i = 0; i < samples && cover === null; i++) {
      await click(`sample trader ${i + 1} of ${samples}`, `document.querySelectorAll('.chip-btn.mono')[${i}]`);
      cover = await waitFor<string>(`a cover for sample trader ${i + 1}`, coverTitle, 25_000).catch(() => null);
    }
    if (cover === null) throw new Error('no sample trader on Phoenix has a position to cover right now');
    log(`cover offered: "${cover}"`);
  } else {
    await click(
      `the ${DEADLINE} deadline`,
      `[...document.querySelectorAll('[aria-label="Deadline"] button')].find((b) => (b.dataset.id ?? b.textContent.trim()) === ${JSON.stringify(DEADLINE)})`,
    );
    // A quote between 20 and 60 cents, closest to 35: a real bet, neither a sure thing nor a lottery ticket.
    const quote = await waitFor<string>(
      `a ${SIDE} quote`,
      `(() => {
        const cents = (b) => Number((b.getAttribute('aria-label').match(/([0-9.]+)¢$/) || [])[1]);
        const all = [...document.querySelectorAll('.ladder__row button[aria-label^="Buy ${SIDE}:"]')]
          .filter((b) => !b.disabled && cents(b) >= 20 && cents(b) <= 60)
          .sort((a, b) => Math.abs(cents(a) - 35) - Math.abs(cents(b) - 35));
        if (!all[0]) return null;
        all[0].click();
        return all[0].getAttribute('aria-label');
      })()`,
    );
    log(`picked "${quote}" (${DEADLINE})`);
  }

  const buyLabel = await waitFor<string>(
    'a ready buy button',
    `(() => { const b = document.querySelector('.ticket__buy'); return b && !b.disabled && / for \\$/.test(b.textContent) ? b.textContent : null; })()`,
  );
  if (REJECT) await evaluate('window.__airbagWallet.reject = true');
  const clicked = Date.now();
  await click('the buy button', `document.querySelector('.ticket__buy')`);
  log(`clicked "${buyLabel}"${REJECT ? ', and the wallet will decline' : ''}`);
  const outcome = await waitFor<string>(
    'the buy to land',
    `(() => { const s = document.querySelector('.ticket__status'); const err = s?.querySelector('.ticket__problem'); if (err) return 'error:' + err.textContent; return s?.querySelector('a[href^="/tx/"]')?.getAttribute('href') ?? null; })()`,
    120_000,
  );
  if (REJECT) {
    // A declined request must end with the app's plain explanation and nothing signed.
    const said = outcome.startsWith('error:') ? outcome.slice(6) : `a receipt link, ${outcome}`;
    if (!/declined it in your wallet\. Nothing was sent/.test(said)) throw new Error(`after a decline the app showed ${said}`);
    log(`declined in the wallet; the app said "${said}"`);
  } else {
    if (outcome.startsWith('error:')) throw new Error(`buy failed: ${outcome.slice(6)}`);
    const signature = signatureIn(outcome);
    log(`bought: ${signature}, confirmed ${((Date.now() - clicked) / 1000).toFixed(1)} s after the click`);
    if (!DEMO) {
      const wallet = await evaluate<{ signed: number; versions: unknown[] }>('window.__airbagWallet');
      log(`the wallet signed ${wallet.signed} transaction(s), message versions ${JSON.stringify(wallet.versions)}`);
    }

    // The receipt is rendered on the server from the chain; if its RPC has not seen the
    // transaction yet, the page says so and a reload a few seconds later finds it.
    await cdp('Page.navigate', { url: `${BASE}${outcome}` });
    let receipt: string | null = null;
    for (let attempt = 0; attempt < 6 && receipt === null; attempt++) {
      const heading = await waitFor<string>('the receipt', `document.querySelector('main h1')?.textContent || null`, 60_000);
      if (/bought/i.test(heading)) receipt = heading;
      else if (/not found yet|devnet is busy|devnet did not answer/i.test(heading)) {
        await sleep(3_000);
        await cdp('Page.reload');
        await sleep(1_000);
      } else throw new Error(`the receipt says "${heading}"`);
    }
    if (receipt === null) throw new Error('the receipt page never found the transaction');
    log(`receipt page: "${receipt}"`);
  }
} catch (error) {
  exitCode = 1;
  console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  const text = await evaluate<string>(`document.querySelector('main')?.innerText ?? ''`).catch(() => '');
  if (text) console.error(`the page said:\n${text.replace(/\n{2,}/g, '\n').slice(0, 1_500)}`);
  try {
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    const file = path.join(tmpdir(), 'airbag-browser-failure.png');
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.error(`screenshot: ${file}`);
  } catch {
    // the page is gone
  }
} finally {
  for (const p of problems.slice(0, 10)) console.error(p);
  close();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(exitCode);
