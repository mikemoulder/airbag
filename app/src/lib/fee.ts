// Airbag's distribution fee: what this app takes for selling a trade or a cover, in basis
// points of the premium, paid in the same transaction as the buy and after it (see
// distributionFee in @airbag/client). The pool's spread stays the liquidity providers'; this
// is the business's own revenue line, and the same lever a venue that embeds Airbag uses to
// earn its share. NEXT_PUBLIC_AIRBAG_FEE_BPS=0 turns it off.

import { type Address, isAddress } from '@solana/kit';

import { MAX_DISTRIBUTION_FEE_BPS, distributionFee } from '@airbag/client';

/** The devnet treasury's test-USDC account (owner 5MKTsXwCroozTJUj2KmvdMJ1t63E5BMvaqVorYh3Qd5r). */
const DEVNET_TREASURY_USDC = 'Fp7bMCqeULgP76v8hgT1KUNRdAGRso6j8k3qpdiSbi7q';
const DEFAULT_BPS = 100;

function read(): { bps: number; usdcAccount: Address } | null {
  const rawBps = process.env.NEXT_PUBLIC_AIRBAG_FEE_BPS;
  const bps = rawBps === undefined || rawBps === '' ? DEFAULT_BPS : Number(rawBps);
  const account = process.env.NEXT_PUBLIC_AIRBAG_FEE_ACCOUNT || DEVNET_TREASURY_USDC;
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_DISTRIBUTION_FEE_BPS || !isAddress(account)) {
    throw new Error(`Airbag fee misconfigured: ${rawBps} bps to ${account} (whole bps from 0 to ${MAX_DISTRIBUTION_FEE_BPS}, a token account)`);
  }
  return bps === 0 ? null : { bps, usdcAccount: account };
}

export const FEE = read();
export const FEE_BPS = FEE?.bps ?? 0;

/** The fee on a premium, in USDC base units; zero when the fee is off. */
export const feeOn = (premium: bigint): bigint => (FEE ? distributionFee(premium, FEE.bps) : 0n);

/** "1%" or "0.5%". */
export const feeText = `${FEE_BPS / 100}%`;
