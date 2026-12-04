'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, use, type ReactNode } from 'react';
import { useApi } from '@/lib/api';
import { Toaster } from './ui';
import { BottomNav, BrandMark, headerClass, type NavItem } from './BottomNav';

export interface DealerMe {
  id: string; code: string; name: string; phone: string; region: string; city: string; status: 'active' | 'hold' | 'archived';
}

const Ctx = createContext<{ dealer: DealerMe | null; reload: () => void } | null>(null);
export function useDealer() {
  const v = use(Ctx);
  if (!v) throw new Error('useDealer outside DealerShell');
  return v;
}

const NAV: NavItem[] = [
  { href: '/dealer', label: 'Home', icon: 'home' },
  { href: '/dealer/scan', label: 'Scan', icon: 'scan', featured: true },
  { href: '/dealer/painters', label: 'Painters', icon: 'users' },
  { href: '/dealer/ledger', label: 'Ledger', icon: 'rupee' },
  { href: '/dealer/orders', label: 'Orders', icon: 'truck' },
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
        <header className={headerClass}>
          <Link href="/dealer" className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl focus-visible:outline-3 focus-visible:outline-mango">
            <BrandMark />
            <span className="min-w-0">
              <span className="block truncate font-black leading-tight tracking-tight">{dealer?.name ?? 'Orion Dealer'}</span>
              <span className="block font-mono text-[11px] text-mango">{dealer ? `${dealer.code} · ${dealer.city}` : ' '}</span>
            </span>
          </Link>
          {dealer?.status === 'hold' && <span className="rounded-full bg-rose-600 px-2.5 py-1 text-xs font-bold ring-2 ring-white/20">On hold</span>}
        </header>
        {dealer?.status === 'hold' && (
          <p className="border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-800">Your account is on hold by Orion HQ. Scanning and ordering are blocked — please contact HQ.</p>
        )}
        <main className="pb-nav">{children}</main>
        <BottomNav items={NAV} isActive={active} />
        <Toaster />
      </div>
    </Ctx>
  );
}
