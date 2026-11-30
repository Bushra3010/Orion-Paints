'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useT, type Key } from '@/lib/i18n';
import { num } from '@/lib/format';
import { PainterProvider, usePainter } from './painter';
import { DealerShell } from './DealerShell';
import { Toaster } from './ui';

const NAV: { href: string; key: Key; icon: string }[] = [
  { href: '/', key: 'nav.home', icon: '⌂' },
  { href: '/wallet', key: 'nav.wallet', icon: '◎' },
  { href: '/store', key: 'nav.store', icon: '✦' },
  { href: '/kawach', key: 'nav.kawach', icon: '⛨' },
  { href: '/activity', key: 'nav.activity', icon: '☰' },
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
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-navy px-4 py-2.5 text-white">
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-mango font-black text-navy">O</span>
          <span className="font-extrabold">Orion</span>
        </Link>
        <div className="flex items-center gap-2">
          {me && (
            <Link href="/wallet" className="rounded-full bg-white/10 px-3 py-1.5 font-mono text-sm font-bold text-mango">
              {num(me.painter.rewardPoints)} {t('common.pts')}
            </Link>
          )}
        </div>
      </header>

      <main className="pb-nav">{children}</main>

      <nav aria-label="Main" className="safe-bottom fixed inset-x-0 bottom-0 z-30 mx-auto max-w-lg border-t border-slate-200 bg-white">
        <ul className="grid grid-cols-5">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={active(n.href) ? 'page' : undefined}
                className={`flex min-h-16 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${active(n.href) ? 'text-amber-brand' : 'text-slate-500'}`}>
                <span aria-hidden className={`grid h-8 w-12 place-items-center rounded-full text-xl ${active(n.href) ? 'bg-mango/20' : ''}`}>{n.icon}</span>
                {t(n.key)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Toaster />
    </div>
  );
}
