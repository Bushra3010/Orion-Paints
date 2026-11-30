'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { api, signOut } from '@/lib/api';
import { useLang, useT, type Key } from '@/lib/i18n';
import { num } from '@/lib/format';
import { PainterProvider, usePainter } from './painter';
import { Button, LangSwitch, Toaster } from './ui';

const NAV: { href: string; key: Key; icon: string }[] = [
  { href: '/', key: 'nav.home', icon: '⌂' },
  { href: '/wallet', key: 'nav.wallet', icon: '◎' },
  { href: '/store', key: 'nav.store', icon: '✦' },
  { href: '/kawach', key: 'nav.kawach', icon: '⛨' },
  { href: '/activity', key: 'nav.activity', icon: '☰' },
];

function readRole(): string | null {
  const m = /(?:^|;\s*)orion_m_role=([^;]+)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Mounts Painter mode or Dealer mode from the role the server returned at sign-in (PRD §9.3). */
export function AppShell({ children }: { children: ReactNode }) {
  // Painter mode renders straight away (most users are painters); a dealer session switches after mount.
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the cookie is only readable after mount
    setRole(readRole());
  }, []);
  if (role === 'dealer') return <DealerMode />;
  return (
    <PainterProvider>
      <PainterChrome>{children}</PainterChrome>
    </PainterProvider>
  );
}

function PainterChrome({ children }: { children: ReactNode }) {
  const t = useT();
  const { lang, setLang } = useLang();
  const pathname = usePathname();
  const { me } = usePainter();

  // First load: adopt the language saved on the painter's profile if this device has no choice of its own.
  useEffect(() => {
    if (!me) return;
    let stored: string | null = null;
    try { stored = localStorage.getItem('orion_lang'); } catch { /* ignore */ }
    if (!stored && me.painter.preferredLanguage !== lang) setLang(me.painter.preferredLanguage);
  }, [me, lang, setLang]);

  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-canvas">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-navy px-4 py-2.5 text-white">
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-mango font-black text-navy">O</span>
          <span className="font-extrabold">Orion</span>
        </Link>
        <div className="flex items-center gap-2">
          {me && (
            <Link href="/wallet" className="rounded-full bg-white/10 px-3 py-1.5 font-mono text-sm font-bold text-mango">
              {num(me.painter.rewardPoints, lang)} {t('common.pts')}
            </Link>
          )}
          <LangSwitch dark onChange={(l) => api('/painter/me', { method: 'PATCH', body: { preferredLanguage: l } }).catch(() => undefined)} />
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

/** Dealer mode of the unified app is a later phase; the dealer APIs (scanner, ledger, orders) already exist. */
function DealerMode() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-navy p-8 text-center text-white">
      <div className="grid h-16 w-16 place-items-center rounded-2xl bg-mango text-3xl font-black text-navy">O</div>
      <h1 className="text-xl font-bold">Dealer Counter Portal</h1>
      <p className="max-w-xs text-white/70">The dealer screens (QR scanner, coupon ledger, factory ordering) arrive in the next release of this app.</p>
      <Button variant="outline" onClick={signOut}>Sign out</Button>
    </main>
  );
}
