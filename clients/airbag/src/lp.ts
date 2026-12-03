/**
 * Liquidity providers, mirrored from programs/airbag/src/instructions/liquidity.rs: shares
 * priced at net asset value with the ERC-4626 virtual offset, both directions rounded down
 * in the pool's favour, and withdrawals limited to capital that no outcome needs.
 */

import type { Address, Instruction, TransactionSigner } from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import type { AirbagAddresses } from './airbag';
import { AIRBAG_PROGRAM_ADDRESS, type Pool, getLpDepositInstruction, getLpWithdrawInstruction } from './generated';

/** constants.rs LP_VIRTUAL_SHARES and LP_VIRTUAL_ASSETS. */
export const LP_VIRTUAL_SHARES = 1_000n;
export const LP_VIRTUAL_ASSETS = 1n;

/** shares_for_deposit: amount x (supply + virtual shares) / (nav + virtual assets), rounded down. */
export function sharesForDeposit(amount: bigint, supply: bigint, nav: bigint): bigint {
  return (amount * (supply + LP_VIRTUAL_SHARES)) / (nav + LP_VIRTUAL_ASSETS);
}

/** usdc_for_shares: shares x (nav + virtual assets) / (supply + virtual shares), rounded down. */
export function usdcForShares(shares: bigint, supply: bigint, nav: bigint): bigint {
  return (shares * (nav + LP_VIRTUAL_ASSETS)) / (supply + LP_VIRTUAL_SHARES);
}

/** Pool::free_capital: the vault minus what the worst outcome of every open market needs. */
export function freeCapital(pool: Pool, vaultBalance: bigint): bigint {
  return vaultBalance > pool.reserved ? vaultBalance - pool.reserved : 0n;
}

/**
 * The largest number of shares a withdrawal can burn now, given the free-capital limit,
 * or 0n when no withdrawal would pay anything (the program rejects a zero payout).
 */
export function withdrawableShares(held: bigint, supply: bigint, nav: bigint, free: bigint): bigint {
  if (held === 0n) return 0n;
  if (usdcForShares(held, supply, nav) <= free) return usdcForShares(held, supply, nav) > 0n ? held : 0n;
  // usdcForShares is monotone in shares: search the largest count whose payout fits.
  let lo = 0n;
  let hi = held;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (usdcForShares(mid, supply, nav) <= free) lo = mid;
    else hi = mid - 1n;
  }
  return usdcForShares(lo, supply, nav) > 0n ? lo : 0n;
}

export async function shareAccountOf(owner: Address, addrs: AirbagAddresses): Promise<Address> {
  const [ata] = await findAssociatedTokenPda({ owner, mint: addrs.shareMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  return ata;
}

async function lpAccounts(provider: TransactionSigner, addrs: AirbagAddresses) {
  const [[providerUsdc], providerShares] = await Promise.all([
    findAssociatedTokenPda({ owner: provider.address, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS }),
    shareAccountOf(provider.address, addrs),
  ]);
  return {
    accounts: {
      provider,
      pool: addrs.pool,
      vault: addrs.vault,
      shareMint: addrs.shareMint,
      providerUsdc,
      providerShares,
      eventAuthority: addrs.eventAuthority,
      program: AIRBAG_PROGRAM_ADDRESS,
    },
    // Both token accounts are created if missing, so a first deposit needs nothing else.
    setup: [
      getCreateAssociatedTokenIdempotentInstruction({ payer: provider, ata: providerUsdc, owner: provider.address, mint: addrs.usdcMint }),
      getCreateAssociatedTokenIdempotentInstruction({ payer: provider, ata: providerShares, owner: provider.address, mint: addrs.shareMint }),
    ],
  };
}

export async function lpDepositInstructions(r: { provider: TransactionSigner; addrs: AirbagAddresses; amount: bigint }): Promise<Instruction[]> {
  const { accounts, setup } = await lpAccounts(r.provider, r.addrs);
  return [...setup, getLpDepositInstruction({ ...accounts, amount: r.amount })];
}

export async function lpWithdrawInstructions(r: { provider: TransactionSigner; addrs: AirbagAddresses; shares: bigint }): Promise<Instruction[]> {
  const { accounts, setup } = await lpAccounts(r.provider, r.addrs);
  return [...setup, getLpWithdrawInstruction({ ...accounts, shares: r.shares })];
}
