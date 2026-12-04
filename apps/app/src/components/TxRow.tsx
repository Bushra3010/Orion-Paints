'use client';

import { useTx } from '@/lib/i18n';
import { dateTime, num } from '@/lib/format';
import { Icon, type IconName } from './icons';

/** Icon and colour tile per transaction type. */
const ICON: Record<string, [IconName, string]> = {
  qr_scan: ['scan', 'bg-amber-brand/15 text-orange-ink'],
  life_store_redeem: ['gift', 'bg-mango/30 text-navy'],
  life_store_refund: ['wallet', 'bg-sky-100 text-sky-800'],
  kawach_renewal: ['shield', 'bg-emerald-100 text-emerald-800'],
  kawach_refund: ['shield', 'bg-sky-100 text-sky-800'],
  admin_bonus: ['star', 'bg-navy text-mango'],
  admin_adjustment: ['spark', 'bg-slate-200 text-slate-700'],
};

/** One wallet statement line: what happened, when, and the points in or out. */
export function TxRow({ tx, sub }: { tx: { type: string; pointsDelta: number; balanceAfter: number; description: string; createdAt: string }; sub?: React.ReactNode }) {
  const tr = useTx();
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${(ICON[tx.type] ?? ICON.admin_adjustment)[1]}`}>
        <Icon name={(ICON[tx.type] ?? ICON.admin_adjustment)[0]} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-bold text-navy">{tr(`tx.${tx.type}`, tx.type)}</div>
        <div className="truncate text-xs text-slate-500">{tx.description}</div>
        {sub}
        <div className="mt-0.5 text-[11px] text-slate-500">{dateTime(tx.createdAt)}</div>
      </div>
      <div className="text-right">
        <div className={`font-mono text-base font-extrabold ${tx.pointsDelta < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{tx.pointsDelta > 0 ? '+' : ''}{num(tx.pointsDelta)}</div>
        <div className="font-mono text-[11px] text-slate-500">= {num(tx.balanceAfter)}</div>
      </div>
    </li>
  );
}
