import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import type { ReactNode } from 'react';

import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';

import { Providers } from './providers';

// Share cards need absolute URLs: the deployed address (set it, or Vercel's own), else the dev server.
const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000');

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Airbag: touch markets on SOL, settled by Pyth',
  description:
    'Will SOL touch your price before your deadline? Buy Yes or No from one USDC pool, or cover a Phoenix perp at its liquidation price. Paid on Pyth’s signed price.',
  icons: { icon: '/favicon.svg' },
  openGraph: {
    type: 'website',
    title: 'Airbag: touch markets on SOL, settled by Pyth',
    description: 'Any price, any deadline, Yes or No. One USDC pool makes the market; a signed Pyth price settles it.',
    // the home page's first screen (the hero tile from the design checks)
    images: [{ url: '/share.jpg', width: 1440, height: 900, alt: 'Airbag: touch markets for SOL traders' }],
  },
  twitter: { card: 'summary_large_image', images: ['/share.jpg'] },
  other: { 'site-kind': 'software', 'page-type': 'software' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

// The design kit's tokens, exactly as start.mjs brand printed them for a software page:
// Airbag's own colours (the logo's yellow as the one accent), type dealt by the kit
// (Familjen Grotesk with IBM Plex Mono).
const TOKENS = `:root {
  --p-bg: #ffffff; --p-surface: #f4f6f8; --p-ink: #101418; --p-muted: #4a535d;
  --p-accent: #ffd84a; --p-accent-ink: #111111; --p-action: #101418; --p-action-ink: #ffffff;
  --p-inv-bg: #101418; --p-inv-surface: #1d2125; --p-inv-ink: #ffffff; --p-inv-muted: #9a9c9e;
  --p-inv-accent: #ffd84a; --p-inv-accent-ink: #111111; --p-inv-action: #ffd84a; --p-inv-action-ink: #111111;
  --font-display: "Familjen Grotesk", system-ui, sans-serif;
  --font-text: "Familjen Grotesk", system-ui, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  --display-weight: 400;
  --display-tracking: -0.03em;
  --display-tracking-xl: -0.04em;
}`;

const ENTER = "document.documentElement.classList.add('m-enter');setTimeout(()=>document.documentElement.classList.add('m-enter-done'),700)";
// The moments loader's head line (moments.md): finished states show if a module fails.
const MOMENTS = "document.documentElement.classList.add('mo-js');setTimeout(()=>document.documentElement.classList.add('mo-safe'),2500)";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-type="software" data-radius="sharp" data-ground="sand" data-buttons="pill" data-motion="" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400..700&family=IBM+Plex+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
        <link rel="stylesheet" href="/assets/system.css" />
        <link rel="stylesheet" href="/assets/ui/base.css" />
        <link rel="stylesheet" href="/assets/ui/cards.css" />
        <link rel="stylesheet" href="/assets/motion/motion.css" />
        <link rel="stylesheet" href="/assets/backgrounds/backgrounds.css" />
        <link rel="stylesheet" href="/assets/layout/layout.css" />
        <link rel="stylesheet" href="/assets/icons/icon.css" />
        {/* page CSS after the kit, so it reads as the kit's last word (the skill's order) */}
        <link rel="stylesheet" href="/app.css" />
        <style dangerouslySetInnerHTML={{ __html: TOKENS }} />
        <script dangerouslySetInnerHTML={{ __html: ENTER }} />
        <script dangerouslySetInnerHTML={{ __html: MOMENTS }} />
        <link rel="modulepreload" href="/assets/moments/moments.js" />
        <link rel="modulepreload" href="/assets/moments/lib.js" />
        <link rel="modulepreload" href="/assets/moments/word-highlight/moment.js" />
        <script src="/assets/backgrounds/backgrounds.js" />
      </head>
      <body suppressHydrationWarning>
        <Providers>
          <SiteHeader />
          {children}
          <SiteFooter />
        </Providers>
        <Script type="module" src="/assets/system.js" strategy="lazyOnload" />
        <Script type="module" src="/assets/motion/motion.js" strategy="lazyOnload" />
        <Script type="module" src="/assets/layout/layout.js" strategy="lazyOnload" />
      </body>
    </html>
  );
}
