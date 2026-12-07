'use client';

// Buying, shared by the board's ticket and Protect: re-read the chain right before
// building the transaction, quote again from exactly what the program will read, bound
// the charge with max_cost, then send. Also the devnet test USDC faucet.

import { useState } from 'react';
import { type Address } from '@solana/kit';
import { useClient } from '@solana/react';
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token';

import {
  type AirbagAddresses,
  type BuyProblem,
  type MarketKey,
  PYTH_SOL_USD_DEVNET,
  Side,
  buyInstructions,
  fetchMaybePosition,
  getDevnetClaimTestUsdcInstruction,
  marketAndPosition,
  quoteBuy,
  readTradeState,
} from '@airbag/client';

import { type AppClient, addresses } from '@/lib/kit';
import { usd } from '@/lib/format';
import { FEE, feeOn } from '@/lib/fee';

import { useAccountState } from './use-account';
import { useSend } from './use-send';

/** Room for the price to move between the quote and the slot the buy lands in. */
export const SLIPPAGE_BPS = 300;
/** What the in-app faucet hands out per claim: $1,000 of test USDC. */
export const FAUCET_USDC = 1_000_000_000n;

export function problemText(problem: BuyProblem, minOrder: bigint): string {
  switch (problem) {
    case 'buys-paused':
      return 'The pool has paused new buys.';
    case 'asset-disabled':
      return 'SOL markets are paused.';
    case 'level-off-grid':
      return 'Prices go in steps of one cent.';
    case 'deadline-off-grid':
    case 'deadline-out-of-range':
      return 'Deadlines run from 5 minutes to 7 days out. Pick a deadline again.';
    case 'price-rejected':
      return 'The latest Pyth price failed a check (its confidence band is too wide). The next update comes within a minute.';
    case 'price-stale':
      return 'The Pyth price is over a minute old. Devnet updates come about every 30 seconds; try again shortly.';
    case 'wrong-direction':
    case 'already-touched':
      return 'SOL is already past this price, so this market would settle at once.';
    case 'market-not-open':
      return 'This market has settled.';
    case 'market-expired':
      return 'This deadline has passed.';
    case 'order-too-small':
      return `The smallest order pays ${usd(minOrder)}.`;
    case 'yes-not-offered':
      return 'Yes is not sold at 99¢ or more: the touch is close to certain.';
    case 'market-cap':
      return 'That puts more of the pool on one market than it allows. Try a smaller payout.';
  }
}

export function useBuy() {
  const client = useClient<AppClient>();
  const { state: sent, send, reset, connected } = useSend();
  const [preparing, setPreparing] = useState(false);
  const [prepError, setPrepError] = useState<string | null>(null);

  const buy = async (addrs: AirbagAddresses, key: MarketKey, side: Side, shares: bigint, label: string) => {
    if (!connected?.signer) return null;
    setPreparing(true);
    setPrepError(null);
    reset();
    try {
      const owner = connected.account.address as Address;
      const { market, position } = await marketAndPosition(addrs, key, owner);
      // Quote again from what the program will read, so the bound covers the latest price.
      const [fresh, existing] = await Promise.all([
        readTradeState(client.rpc, addrs, market),
        fetchMaybePosition(client.rpc, position),
      ]);
      const fq = quoteBuy(fresh, key, side, shares, SLIPPAGE_BPS);
      if (fq.problem) {
        setPrepError(problemText(fq.problem, fresh.pool.params.minOrder));
        return null;
      }
      const instructions = await buyInstructions({
        buyer: connected.signer,
        addrs,
        key,
        side,
        shares,
        maxCost: fq.maxCost,
        priceAccount: PYTH_SOL_USD_DEVNET,
        createMarket: fresh.market === null,
        openPosition: !existing.exists,
        fee: FEE ? { usdcAccount: FEE.usdcAccount, amount: feeOn(fq.cost) } : undefined,
      });
      setPreparing(false);
      return await send(label, instructions);
    } catch (error) {
      setPrepError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      setPreparing(false);
    }
  };

  const clearError = () => setPrepError(null);
  return { buy, sent, reset, connected, preparing, prepError, clearError, busy: preparing || sent.status === 'pending' };
}

export function useTestUsdc() {
  const account = useAccountState();
  const { state, send, reset, connected } = useSend();

  const claim = async () => {
    if (!connected?.signer || !account.data) return null;
    const addrs = await addresses();
    return send('Get test USDC', [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: connected.signer,
        ata: account.data.usdcAccount,
        owner: connected.account.address as Address,
        mint: addrs.usdcMint,
      }),
      getDevnetClaimTestUsdcInstruction({
        claimer: connected.signer,
        testUsdcMint: addrs.usdcMint,
        claimerUsdc: account.data.usdcAccount,
        amount: FAUCET_USDC,
      }),
    ]);
  };

  return { claim, state, reset, account };
}
