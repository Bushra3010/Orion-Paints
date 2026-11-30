'use client';

import { useLang, useTx } from '@/lib/i18n';
import { dateTime, num } from '@/lib/format';

const ICON: Record<string, string> = {
  qr_scan: '🪣', life_store_redeem: '🎁', life_store_refund: '↩️', kawach_renewal: '🛡️', kawach_refund: '↩️', admin_bonus: '⭐', admin_adjustment: '⚖️',
};

/** One wallet statement line: what happened, when, and the points in or out. */
export function TxRow({ tx, sub }: { tx: { type: string; pointsDelta: number; balanceAfter: number; description: string; createdAt: string }; sub?: React.ReactNode }) {
  const { lang } = useLang();
  const tr = useTx();
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-lg">{ICON[tx.type] ?? '•'}</span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-navy">{tr(`tx.${tx.type}`, tx.type)}</div>
        <div className="truncate text-xs text-slate-500">{tx.description}</div>
        {sub}
        <div className="mt-0.5 text-[11px] text-slate-400">{dateTime(tx.createdAt, lang)}</div>
      </div>
      <div className="text-right">
        <div className={`font-mono font-bold ${tx.pointsDelta < 0 ? 'text-bad' : 'text-emerald-600'}`}>{tx.pointsDelta > 0 ? '+' : ''}{num(tx.pointsDelta, lang)}</div>
        <div className="font-mono text-[11px] text-slate-400">= {num(tx.balanceAfter, lang)}</div>
      </div>
    </li>
  );
}
