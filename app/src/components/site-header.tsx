'use client';

// The dealt nav-centre bar (sections-library.md): the logo on the left line, four words on the
// page axis, the wallet as the one plain second action and the main action as the one button.

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { Mark } from './logo';
import { WalletButton } from './wallet-button';

export const MAIN_ACTION = 'Start trading';
export const MAIN_ACTION_HREF = '/#board';

const LINKS = [
  { href: '/', label: 'Markets' },
  { href: '/protect', label: 'Protect' },
  { href: '/pool', label: 'Pool' },
  { href: '/activity', label: 'Activity' },
];

export function SiteHeader() {
  const path = usePathname();
  // aria-current only on an inner page: the home page leaves every word unmarked.
  const current = (href: string) =>
    href === '/' ? path.startsWith('/market') : path !== '/' && path.startsWith(href);
  return (
    <header className="nav nav--centre">
      <div className="wrap nav__bar">
        <a className="skip-link" href="#top">
          Skip to content
        </a>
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
          <WalletButton />
          <Link className="btn btn--primary" href={MAIN_ACTION_HREF}>
            {MAIN_ACTION}
          </Link>
        </div>
        <button className="nav__toggle" type="button" aria-expanded="false" aria-label="Menu">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M2 5h14M2 13h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
  );
}
