// Links out to Solana Explorer on devnet, and the one settlement the pages point at.

/** Market 7VSg's TouchProven transaction on devnet (Dec 3 2026): the receipt page explains it
 * event by event, so the home page, the hero and Activity all link to it. */
export const PROOF_TX = '53iVS3jyoKKDAikiF6jqXyZHUELer4X7B5xLGanaZ4zsemATt2yc9r4EYz66tUo99CcGQUd5jYXRUePNcEtgV4n2';

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}
