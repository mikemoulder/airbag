// Brings the devnet deployment to a working state. Every step reads the chain first and
// skips what already exists, so rerunning is safe.
//
//   1. test USDC: a mint whose authority is a program PDA, so anyone can claim from it
//   2. the pool, with the keeper as risk authority
//   3. the SOL/USD asset, on Pyth's sponsored devnet price account
//   4. seed liquidity from the admin, up to SEED_USD of net asset value
//
// Run: npm run setup:devnet
// Reads .env: SOLANA_RPC_URL, ADMIN_KEYPAIR_PATH, KEEPER_KEYPAIR_PATH (or KEEPER_ADDRESS),
// SEED_USD. Refuses to sign against any cluster but devnet.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

import {
  type Address,
  type Instruction,
  address,
  createClient,
  createKeyPairSignerFromBytes,
  getUtf8Encoder,
} from '@solana/kit';
import { solanaRpc } from '@solana/kit-plugin-rpc';
import { signerFromFile } from '@solana/kit-plugin-signer';
import {
  TOKEN_PROGRAM_ADDRESS,
  fetchMaybeMint,
  fetchMaybeToken,
  fetchToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import {
  AIRBAG_PROGRAM_ADDRESS,
  DEVNET_GENESIS_HASH,
  type PoolParamsArgs,
  SOL_EXPONENT,
  SOL_LEVEL_TICK,
  SOL_USD_FEED_ID,
  airbagAddresses,
  explainError,
  fetchMaybeAsset,
  fetchMaybePool,
  fetchPool,
  getAdminAddAssetInstruction,
  getAdminInitPoolInstruction,
  getDevnetClaimTestUsdcInstruction,
  getDevnetInitTestUsdcInstruction,
  getLpDepositInstruction,
} from '@airbag/client';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const home = (p: string) => (p.startsWith('~/') ? `${homedir()}${p.slice(1)}` : p);
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const adminPath = home(process.env.ADMIN_KEYPAIR_PATH || '~/.config/solana/airbag-admin.json');
const keeperPath = home(process.env.KEEPER_KEYPAIR_PATH || '~/.config/solana/airbag-keeper.json');
const seedUsd = BigInt(process.env.SEED_USD || '100000');

/** The program's PoolParams::DEFAULT (programs/airbag/src/state/pool.rs). */
const POOL_PARAMS: PoolParamsArgs = {
  yesMarginBps: 11_000,
  busyMarginBps: 12_500,
  noFactorBps: 9_000,
  minYesBpsPerDay: 5,
  maxYesPriceBps: 9_900,
  minNoPriceBps: 100,
  busyThresholdBps: 500,
  maxMarketLossBps: 1_000,
  maxPriceAgeSecs: 60,
  maxConfBps: 100,
  settleGraceSecs: 120,
  challengeSecs: 30,
  touchBufferSecs: 5,
  settleTip: 100_000n,
  minOrder: 1_000_000n,
};

/** SOL/USD: $0.01 levels, 75% volatility to start, the keeper may move it within 20-300%. */
const SOL_ASSET = {
  feedId: SOL_USD_FEED_ID,
  symbol: Uint8Array.from({ length: 8 }, (_, i) => getUtf8Encoder().encode('SOL')[i] ?? 0),
  exponent: SOL_EXPONENT,
  levelTick: SOL_LEVEL_TICK,
  sigmaBps: 7_500,
  minSigmaBps: 2_000,
  maxSigmaBps: 30_000,
};

/** The program's FAUCET_MAX_PER_CALL: $10,000 of test USDC. */
const FAUCET_MAX = 10_000_000_000n;
const usd = (base: bigint) => `$${(Number(base) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const client = await createClient()
  .use(signerFromFile(adminPath))
  .use(solanaRpc({ rpcUrl, transactionConfig: { version: 1 } }));

const genesis = await client.rpc.getGenesisHash().send();
if (genesis !== DEVNET_GENESIS_HASH) {
  throw new Error(`refusing to sign: ${rpcUrl} is not devnet (genesis ${genesis})`);
}

const keeper: Address = process.env.KEEPER_ADDRESS
  ? address(process.env.KEEPER_ADDRESS)
  : (await createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(readFileSync(keeperPath, 'utf8'))))).address;

const a = await airbagAddresses();
const admin = client.identity;

console.log(`program     ${AIRBAG_PROGRAM_ADDRESS}`);
console.log(`admin       ${admin.address}`);
console.log(`keeper      ${keeper} (risk authority)`);
console.log(`test USDC   ${a.usdcMint}`);
console.log(`pool        ${a.pool}`);
console.log(`vault       ${a.vault}`);
console.log(`LP shares   ${a.shareMint}`);
console.log(`SOL asset   ${a.asset}\n`);

async function send(label: string, instructions: Instruction[]): Promise<void> {
  process.stdout.write(`${label} ... `);
  try {
    const result = await client.sendTransaction(instructions);
    console.log(`ok\n  https://explorer.solana.com/tx/${result.context.signature}?cluster=devnet`);
  } catch (error) {
    const e = explainError(error);
    console.log(`failed: ${e.name ? `${e.name}: ` : ''}${e.message}`);
    for (const line of e.logs ?? []) console.log(`    ${line}`);
    process.exit(1);
  }
}

// 1. Test USDC.
if ((await fetchMaybeMint(client.rpc, a.usdcMint)).exists) {
  console.log('test USDC mint exists');
} else {
  await send('create the test USDC mint', [
    getDevnetInitTestUsdcInstruction({ payer: client.payer, testUsdcMint: a.usdcMint }),
  ]);
}

// 2. The pool.
const existingPool = await fetchMaybePool(client.rpc, a.pool);
if (existingPool.exists) {
  console.log(`pool exists, risk authority ${existingPool.data.riskAuthority}`);
  if (existingPool.data.riskAuthority !== keeper) console.log('  note: risk authority is not this keeper');
} else {
  await send('create the pool', [
    getAdminInitPoolInstruction({
      authority: admin,
      usdcMint: a.usdcMint,
      pool: a.pool,
      vault: a.vault,
      shareMint: a.shareMint,
      eventAuthority: a.eventAuthority,
      program: AIRBAG_PROGRAM_ADDRESS,
      params: POOL_PARAMS,
      riskAuthority: keeper,
    }),
  ]);
}

// 3. The SOL/USD asset.
if ((await fetchMaybeAsset(client.rpc, a.asset)).exists) {
  console.log('SOL/USD asset exists');
} else {
  await send('add the SOL/USD asset', [
    getAdminAddAssetInstruction({ authority: admin, pool: a.pool, asset: a.asset, ...SOL_ASSET }),
  ]);
}

// 4. Seed liquidity up to the target net asset value.
const pool = await fetchPool(client.rpc, a.pool);
const vault = await fetchToken(client.rpc, a.vault);
const nav = vault.data.amount - pool.data.markedLiabilities;
const target = seedUsd * 1_000_000n;
if (nav >= target) {
  console.log(`pool NAV ${usd(nav)} already at or above the ${usd(target)} target`);
} else {
  const need = target - nav;
  const [adminUsdc] = await findAssociatedTokenPda({ owner: admin.address, mint: a.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const [adminShares] = await findAssociatedTokenPda({ owner: admin.address, mint: a.shareMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const held = await fetchMaybeToken(client.rpc, adminUsdc);
  let short = need - (held.exists ? held.data.amount : 0n);
  const instructions: Instruction[] = [
    getCreateAssociatedTokenIdempotentInstruction({ payer: client.payer, ata: adminUsdc, owner: admin.address, mint: a.usdcMint }),
    getCreateAssociatedTokenIdempotentInstruction({ payer: client.payer, ata: adminShares, owner: admin.address, mint: a.shareMint }),
  ];
  while (short > 0n) {
    const amount = short < FAUCET_MAX ? short : FAUCET_MAX;
    instructions.push(
      getDevnetClaimTestUsdcInstruction({ claimer: admin, testUsdcMint: a.usdcMint, claimerUsdc: adminUsdc, amount }),
    );
    short -= amount;
  }
  instructions.push(
    getLpDepositInstruction({
      provider: admin,
      pool: a.pool,
      vault: a.vault,
      shareMint: a.shareMint,
      providerUsdc: adminUsdc,
      providerShares: adminShares,
      eventAuthority: a.eventAuthority,
      program: AIRBAG_PROGRAM_ADDRESS,
      amount: need,
    }),
  );
  await send(`deposit ${usd(need)} of liquidity`, instructions);
}

// Where it stands.
const after = await fetchPool(client.rpc, a.pool);
const vaultAfter = await fetchToken(client.rpc, a.vault);
const balance = vaultAfter.data.amount;
console.log(`\nvault ${usd(balance)}  reserved ${usd(after.data.reserved)}  marked ${usd(after.data.markedLiabilities)}`);
console.log(`NAV ${usd(balance - after.data.markedLiabilities)}  free capital ${usd(balance - after.data.reserved)}  open markets ${after.data.openMarkets}`);
