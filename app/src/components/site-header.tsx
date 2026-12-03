'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { Mark } from './logo';
import { WalletButton } from './wallet-button';

const LINKS = [
  { href: '/', label: 'Markets' },
  { href: '/protect', label: 'Protect' },
  { href: '/pool', label: 'Pool' },
  { href: '/activity', label: 'Activity' },
];

export function SiteHeader() {
  const path = usePathname();
  const current = (href: string) => (href === '/' ? path === '/' || path.startsWith('/market') : path.startsWith(href));
  return (
    <header className="nav">
      <div className="wrap nav__bar">
        <a className="skip-link" href="#top">Skip to content</a>
        <Link className="nav__logo" href="/">
          <Mark />
          Airbag
        </Link>
        <nav className="nav__links" aria-label="Main">
          {LINKS.map((l) => (
            <div className="nav__item" key={l.href}>
              <Link className="nav__link" href={l.href} aria-current={current(l.href) ? 'page' : undefined}>
                {l.label}
              </Link>
            </div>
          ))}
        </nav>
        <div className="nav__actions">
          <span className="net-pill t-label">Devnet</span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
