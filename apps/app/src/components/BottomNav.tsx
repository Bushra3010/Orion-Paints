import Link from 'next/link';
import { Icon, type IconName } from './icons';

export interface NavItem { href: string; label: string; icon: IconName; featured?: boolean }

/** Brand mark used in the painter and dealer headers. */
export function BrandMark({ className = 'h-9 w-9 text-base' }: { className?: string }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-xl bg-brand font-black text-navy shadow-[0_6px_16px_-6px_rgb(255_106_0/0.8)] ${className}`}>O</span>
  );
}

/** Sticky black top bar with the orange → mango accent line underneath. */
export const headerClass = 'sticky top-0 z-30 flex items-center justify-between gap-2 bg-navy px-4 py-2.5 text-white after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-brand';

/** Fixed bottom navigation: active tab gets an orange pill; a `featured` item is a raised black action button. */
export function BottomNav({ items, isActive }: { items: NavItem[]; isActive: (href: string) => boolean }) {
  return (
    <nav aria-label="Main" className="safe-bottom fixed inset-x-0 bottom-0 z-30 mx-auto max-w-lg border-t border-black/5 bg-white/95 shadow-[0_-8px_24px_-12px_rgb(11_11_15/0.18)] backdrop-blur">
      <ul className="grid grid-cols-5">
        {items.map((n) => {
          const on = isActive(n.href);
          return (
            <li key={n.href}>
              <Link href={n.href} aria-current={on ? 'page' : undefined}
                className={`group flex min-h-16 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors focus-visible:outline-3 focus-visible:-outline-offset-4 focus-visible:outline-amber-brand ${on ? 'font-extrabold text-navy' : 'font-semibold text-slate-500'}`}>
                {n.featured ? (
                  <span aria-hidden className={`-mt-5 grid h-12 w-12 place-items-center rounded-2xl ring-4 ring-white transition-transform group-active:scale-95 ${on ? 'bg-brand text-navy' : 'bg-navy text-mango'} shadow-[0_8px_18px_-6px_rgb(11_11_15/0.6)]`}>
                    <Icon name={n.icon} className="h-6 w-6" />
                  </span>
                ) : (
                  <span aria-hidden className={`grid h-8 w-14 place-items-center rounded-full transition-all duration-200 ${on ? 'bg-amber-brand text-navy shadow-[0_6px_14px_-6px_rgb(255_106_0/0.9)]' : 'group-active:bg-slate-100'}`}>
                    <Icon name={n.icon} className="h-[22px] w-[22px]" strokeWidth={on ? 2.4 : 2} />
                  </span>
                )}
                {n.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
