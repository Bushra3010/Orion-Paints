'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useCan, useStaff, type Module } from './session';
import { Toaster } from './ui';
import { Icon, type IconName } from './icons';
import { NotificationBell } from './Notifications';

const NAV: { href: string; label: string; icon: IconName; modules?: Module[]; salesmanOnly?: boolean }[] = [
  { href: '/field', label: 'My Field Desk', icon: 'store', salesmanOnly: true },
  { href: '/', label: 'Executive Overview', icon: 'overview' },
  { href: '/products', label: 'Products & SKUs', icon: 'box', modules: ['products'] },
  { href: '/qr-batches', label: 'QR Batch Production', icon: 'qr', modules: ['qrBatches'] },
  { href: '/qr-codes', label: 'QR Inventory Registry', icon: 'list', modules: ['qrBatches'] },
  { href: '/dealers', label: 'Dealers & Maal Khapat', icon: 'store', modules: ['dealers'] },
  { href: '/collections', label: 'Daily Collection', icon: 'coins', modules: ['dealers'] },
  { href: '/payment-reminders', label: 'Payment Reminders', icon: 'alert', modules: ['dealers'] },
  { href: '/tasks', label: 'Salesman Tasks', icon: 'list', modules: ['tasks'] },
  { href: '/painters', label: 'Painters Directory', icon: 'users', modules: ['painters'] },
  { href: '/orders', label: 'Order Management', icon: 'truck', modules: ['orders', 'lifeStore'] },
  { href: '/life-store', label: 'Life Store Catalog', icon: 'gift', modules: ['lifeStore'] },
  { href: '/kawach', label: 'Suraksha Kawach', icon: 'shield', modules: ['kawach'] },
  { href: '/schemes', label: 'Painter Schemes', icon: 'star', modules: ['schemes'] },
  { href: '/credit-notes', label: 'Party Credit Notes', icon: 'rupee', modules: ['creditNotes'] },
  { href: '/intelligence', label: 'Market Intelligence', icon: 'chart', modules: ['analytics'] },
  { href: '/fraud', label: 'Fraud & Risk Center', icon: 'alert', modules: ['fraud'] },
  { href: '/staff', label: 'RBAC & Staff', icon: 'gear', modules: ['staff'] },
  { href: '/audit', label: 'Audit Log & Backups', icon: 'archive', modules: ['audit'] },
];

export function Logo({ light }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div aria-hidden className="grid h-8 w-8 place-items-center rounded-lg bg-brand font-black text-navy shadow-[0_4px_12px_-4px_rgb(255_106_0/0.7)]">O</div>
      <div className="leading-tight">
        <div className={`font-extrabold tracking-tight ${light ? 'text-white' : 'text-navy'}`}>Orion Paints</div>
        <div className={`text-[10px] font-bold uppercase tracking-[0.14em] ${light ? 'text-mango' : 'text-orange-ink'}`}>HQ Admin</div>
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
  const nav = NAV.filter((n) => (n.salesmanOnly ? Boolean(user?.is_salesman) : !n.modules || !user || n.modules.some((m) => can(m, 'view'))))
    .map((n) => (n.href === '/tasks' && user?.is_salesman ? { ...n, label: 'My Tasks' } : n));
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
        <div aria-hidden className="h-1 bg-brand" />
        <div className="px-4 py-4"><Logo light /></div>
        <nav className="flex-1 overflow-y-auto px-2 py-2">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? 'page' : undefined}
              className={`group mb-0.5 flex items-center gap-2.5 rounded-lg px-3 py-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mango ${
                active(n.href) ? 'bg-amber-brand font-semibold text-navy shadow-[0_6px_16px_-8px_rgb(255_106_0/0.9)]' : 'hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <Icon name={n.icon} className={`h-4 w-4 shrink-0 ${active(n.href) ? 'text-navy' : 'text-slate-500 group-hover:text-mango'}`} />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-white/10 px-4 py-3">
          <div className="truncate font-semibold text-white">{user?.name ?? '\u00a0'}</div>
          <div className="truncate text-xs text-slate-400">{user ? `${user.role_name} · ${user.region}` : '\u00a0'}</div>
          <div className="mt-2"><NotificationBell light /></div>
          <div className="mt-2 flex gap-3">
            <Link href="/account/password" className="text-xs font-semibold text-slate-300 hover:text-white hover:underline">Change password</Link>
            <button onClick={logout} className="text-xs font-semibold text-mango hover:underline">Sign out</button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex items-center justify-between gap-3 border-b-[3px] border-amber-brand bg-navy px-4 py-2.5 lg:hidden">
          <Logo light />
          <span className="ml-auto"><NotificationBell light /></span>
          <button onClick={logout} className="text-xs font-semibold text-mango hover:underline">Sign out</button>
        </header>
        <nav className="no-print flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-2 py-1.5 lg:hidden">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined} className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-colors ${active(n.href) ? 'bg-amber-brand text-navy' : 'text-slate-600 hover:bg-slate-100'}`}>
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
