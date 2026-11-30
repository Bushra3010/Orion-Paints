'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, use, type ReactNode } from 'react';
import { useApi } from '@/lib/api';
import { Toaster } from './ui';

export interface DealerMe {
  id: string; code: string; name: string; phone: string; region: string; city: string; status: 'active' | 'hold' | 'archived';
}

const Ctx = createContext<{ dealer: DealerMe | null; reload: () => void } | null>(null);
export function useDealer() {
  const v = use(Ctx);
  if (!v) throw new Error('useDealer outside DealerShell');
  return v;
}

const NAV = [
  { href: '/dealer', label: 'Home', icon: '⌂' },
  { href: '/dealer/scan', label: 'Scan', icon: '⌗' },
  { href: '/dealer/painters', label: 'Painters', icon: '☺' },
  { href: '/dealer/ledger', label: 'Ledger', icon: '₹' },
  { href: '/dealer/orders', label: 'Orders', icon: '⇄' },
];

/** Dealer Counter Portal chrome (PRD §4.2): header with the shop, bottom navigation, toasts. */
export function DealerShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { data, reload } = useApi<{ dealer: DealerMe }>('/dealer/me');
  const dealer = data?.dealer ?? null;
  const active = (href: string) => (href === '/dealer' ? pathname === '/dealer' : pathname.startsWith(href));

  return (
    <Ctx value={{ dealer, reload }}>
      <div className="mx-auto min-h-dvh max-w-lg bg-canvas sm:shadow-2xl">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 bg-navy px-4 py-2.5 text-white">
          <Link href="/dealer" className="flex min-w-0 items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-mango font-black text-navy">O</span>
            <span className="min-w-0">
              <span className="block truncate font-extrabold leading-tight">{dealer?.name ?? 'Orion Dealer'}</span>
              <span className="block font-mono text-[11px] text-mango">{dealer ? `${dealer.code} · ${dealer.city}` : ' '}</span>
            </span>
          </Link>
          {dealer?.status === 'hold' && <span className="rounded-full bg-bad px-2.5 py-1 text-xs font-bold">On hold</span>}
        </header>
        {dealer?.status === 'hold' && (
          <p className="bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700">Your account is on hold by Orion HQ. Scanning and ordering are blocked — please contact HQ.</p>
        )}
        <main className="pb-nav">{children}</main>
        <nav aria-label="Main" className="safe-bottom fixed inset-x-0 bottom-0 z-30 mx-auto max-w-lg border-t border-slate-200 bg-white">
          <ul className="grid grid-cols-5">
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href} aria-current={active(n.href) ? 'page' : undefined}
                  className={`flex min-h-16 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${active(n.href) ? 'text-amber-brand' : 'text-slate-500'}`}>
                  <span aria-hidden className={`grid h-8 w-12 place-items-center rounded-full text-xl ${n.href === '/dealer/scan' ? 'bg-mango text-navy' : active(n.href) ? 'bg-mango/20' : ''}`}>{n.icon}</span>
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Toaster />
      </div>
    </Ctx>
  );
}
