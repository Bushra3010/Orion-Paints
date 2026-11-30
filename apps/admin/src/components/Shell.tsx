'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useCan, useStaff, type Module } from './session';
import { Toaster } from './ui';

const NAV: { href: string; label: string; icon: string; modules?: Module[] }[] = [
  { href: '/', label: 'Executive Overview', icon: '◧' },
  { href: '/products', label: 'Products & SKUs', icon: '▦', modules: ['products'] },
  { href: '/qr-batches', label: 'QR Batch Production', icon: '⌗', modules: ['qrBatches'] },
  { href: '/qr-codes', label: 'QR Inventory Registry', icon: '☰', modules: ['qrBatches'] },
  { href: '/dealers', label: 'Dealers & Maal Khapat', icon: '◍', modules: ['dealers'] },
  { href: '/painters', label: 'Painters Directory', icon: '☺', modules: ['painters'] },
  { href: '/orders', label: 'Order Management', icon: '⇄', modules: ['orders', 'lifeStore'] },
  { href: '/life-store', label: 'Life Store Catalog', icon: '✦', modules: ['lifeStore'] },
  { href: '/kawach', label: 'Suraksha Kawach', icon: '⛨', modules: ['kawach'] },
  { href: '/credit-notes', label: 'Party Credit Notes', icon: '₹', modules: ['creditNotes'] },
  { href: '/intelligence', label: 'Market Intelligence', icon: '◔', modules: ['analytics'] },
  { href: '/fraud', label: 'Fraud & Risk Center', icon: '⚠', modules: ['fraud'] },
  { href: '/staff', label: 'RBAC & Staff', icon: '⚙', modules: ['staff'] },
  { href: '/audit', label: 'Audit Log & Backups', icon: '⎙', modules: ['audit'] },
];

export function Logo({ light }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-8 w-8 place-items-center rounded-md bg-mango font-black text-navy">O</div>
      <div className="leading-tight">
        <div className={`font-bold ${light ? 'text-white' : 'text-navy'}`}>Orion Paints</div>
        <div className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${light ? 'text-mango' : 'text-amber-brand'}`}>HQ Admin</div>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useStaff();
  const can = useCan();
  // Until the profile loads show everything; then only modules this person can view.
  const nav = NAV.filter((n) => !n.modules || !user || n.modules.some((m) => can(m, 'view')));
  const active = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  // After an admin reset, every screen except "Change password" is locked until a new password is set.
  useEffect(() => {
    if (user?.must_change_password && pathname !== '/account/password') router.replace('/account/password');
  }, [user, pathname, router]);

  async function logout() {
    await fetch('/bff/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace('/login');
  }

  return (
    <div className="flex min-h-screen">
      <aside className="no-print sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-navy text-slate-300 lg:flex">
        <div className="px-4 py-4"><Logo light /></div>
        <nav className="flex-1 overflow-y-auto px-2 py-2">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`mb-0.5 flex items-center gap-2.5 rounded-md px-3 py-2 font-medium transition-colors ${
                active(n.href) ? 'bg-mango text-navy' : 'hover:bg-navy-2 hover:text-white'
              }`}
            >
              <span aria-hidden className="w-4 text-center">{n.icon}</span>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-navy-2 px-4 py-3">
          <div className="truncate font-semibold text-white">{user?.name ?? '\u00a0'}</div>
          <div className="truncate text-xs text-slate-400">{user ? `${user.role_name} · ${user.region}` : '\u00a0'}</div>
          <div className="mt-2 flex gap-3">
            <Link href="/account/password" className="text-xs font-semibold text-slate-300 hover:text-white hover:underline">Change password</Link>
            <button onClick={logout} className="text-xs font-semibold text-mango hover:underline">Sign out</button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 lg:hidden">
          <Logo />
          <button onClick={logout} className="text-xs font-semibold text-amber-brand">Sign out</button>
        </header>
        <nav className="no-print flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-1.5 lg:hidden">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-semibold ${active(n.href) ? 'bg-mango text-navy' : 'text-slate-600'}`}>
              {n.label}
            </Link>
          ))}
        </nav>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
      <Toaster />
    </div>
  );
}
