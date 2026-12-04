'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useT, type Key } from '@/lib/i18n';
import { num } from '@/lib/format';
import { PainterProvider, usePainter } from './painter';
import { DealerShell } from './DealerShell';
import { BottomNav, BrandMark, headerClass } from './BottomNav';
import type { IconName } from './icons';
import { Toaster } from './ui';

const NAV: { href: string; key: Key; icon: IconName }[] = [
  { href: '/', key: 'nav.home', icon: 'home' },
  { href: '/wallet', key: 'nav.wallet', icon: 'wallet' },
  { href: '/store', key: 'nav.store', icon: 'gift' },
  { href: '/kawach', key: 'nav.kawach', icon: 'shield' },
  { href: '/activity', key: 'nav.activity', icon: 'list' },
];

/**
 * One app, two modes (PRD §9.3): the server proxy sends a dealer session to /dealer/* and a painter session
 * everywhere else, so the path alone decides which chrome to mount (no flash of the wrong mode).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === '/dealer' || pathname.startsWith('/dealer/')) return <DealerShell>{children}</DealerShell>;
  return (
    <PainterProvider>
      <PainterChrome>{children}</PainterChrome>
    </PainterProvider>
  );
}

function PainterChrome({ children }: { children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const { me } = usePainter();

  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-canvas sm:shadow-2xl">
      <header className={headerClass}>
        <Link href="/" className="flex min-h-11 items-center gap-2 rounded-xl focus-visible:outline-3 focus-visible:outline-mango">
          <BrandMark />
          <span className="text-lg font-black tracking-tight">Orion<span className="text-amber-brand">.</span></span>
        </Link>
        <div className="flex items-center gap-2">
          {me && (
            <Link href="/wallet" className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white/10 px-3.5 font-mono text-sm font-bold text-mango ring-1 ring-mango/30 transition-colors hover:bg-white/15 focus-visible:outline-3 focus-visible:outline-mango">
              <span aria-hidden className="h-2 w-2 rounded-full bg-amber-brand" />
              {num(me.painter.rewardPoints)} {t('common.pts')}
            </Link>
          )}
        </div>
      </header>

      <main className="pb-nav">{children}</main>

      <BottomNav items={NAV.map((n) => ({ href: n.href, label: t(n.key), icon: n.icon }))} isActive={active} />
      <Toaster />
    </div>
  );
}
