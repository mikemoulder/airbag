/**
 * Settling and claiming, for any caller. The program lets anyone prove a touch, resolve an
 * expired market and push a payout, and pays a settler its tip in USDC, so each builder
 * starts with an idempotent create of the USDC account that receives money: a first-time
 * caller, or a holder who closed theirs, never fails on it.
 */

import type { Address, Instruction, TransactionSigner } from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';

import type { AirbagAddresses } from './airbag';
import {
  AIRBAG_PROGRAM_ADDRESS,
  getPublicClaimInstruction,
  getPublicSettleNoInstruction,
  getPublicSettleTouchInstruction,
} from './generated';

/** The owner's USDC account for the pool's mint. */
export async function usdcAccountOf(owner: Address, addrs: AirbagAddresses): Promise<Address> {
  const [ata] = await findAssociatedTokenPda({ owner, mint: addrs.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  return ata;
}

function createUsdc(payer: TransactionSigner, owner: Address, ata: Address, addrs: AirbagAddresses): Instruction {
  return getCreateAssociatedTokenIdempotentInstruction({ payer, ata, owner, mint: addrs.usdcMint });
}

function common(addrs: AirbagAddresses, market: Address) {
  return { pool: addrs.pool, market, vault: addrs.vault, eventAuthority: addrs.eventAuthority, program: AIRBAG_PROGRAM_ADDRESS };
}

/** Proves a touch with a Pyth PriceUpdateV2 account; the program checks it (pyth.rs, settle.rs). */
export async function settleTouchInstructions(r: {
  settler: TransactionSigner;
  addrs: AirbagAddresses;
  market: Address;
  priceAccount: Address;
}): Promise<Instruction[]> {
  const usdc = await usdcAccountOf(r.settler.address, r.addrs);
  return [
    createUsdc(r.settler, r.settler.address, usdc, r.addrs),
    getPublicSettleTouchInstruction({
      ...common(r.addrs, r.market),
      prover: r.settler,
      asset: r.addrs.asset,
      priceUpdate: r.priceAccount,
      proverUsdc: usdc,
    }),
  ];
}

/** Resolves No once the deadline and the grace period have passed with no touch proven. */
export async function settleNoInstructions(r: {
  settler: TransactionSigner;
  addrs: AirbagAddresses;
  market: Address;
}): Promise<Instruction[]> {
  const usdc = await usdcAccountOf(r.settler.address, r.addrs);
  return [
    createUsdc(r.settler, r.settler.address, usdc, r.addrs),
    getPublicSettleNoInstruction({ ...common(r.addrs, r.market), settler: r.settler, settlerUsdc: usdc }),
  ];
}

/** Pays out and closes a position. Anyone may send it; the USDC always goes to the holder. */
export async function claimInstructions(r: {
  claimer: TransactionSigner;
  addrs: AirbagAddresses;
  market: Address;
  position: Address;
  holder: Address;
}): Promise<Instruction[]> {
  const holderUsdc = await usdcAccountOf(r.holder, r.addrs);
  return [
    createUsdc(r.claimer, r.holder, holderUsdc, r.addrs),
    getPublicClaimInstruction({
      ...common(r.addrs, r.market),
      claimer: r.claimer,
      position: r.position,
      holder: r.holder,
      holderUsdc,
    }),
  ];
}
