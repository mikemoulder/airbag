// The real marks of what Airbag works with, as their owners publish them (public/brand):
// Solana's and USDC's from Phoenix's token CDN, Phoenix's and Pyth's from their own sites.
// Each sits beside its name in text, so the image itself is decorative.

const FILES = {
  sol: '/brand/sol.svg',
  usdc: '/brand/usdc.svg',
  pyth: '/brand/pyth.png',
  phoenix: '/brand/phoenix.png',
} as const;

export type BrandName = keyof typeof FILES;

export function Brand({ name, size = 20, label }: { name: BrandName; size?: number; label?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={`brand brand--${name}`}
      src={FILES[name]}
      width={size}
      height={size}
      alt={label ?? ''}
      aria-hidden={label ? undefined : true}
    />
  );
}
