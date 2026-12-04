'use client';

import { useEffect, useState } from 'react';
import { Badge, Card, ErrorState, Spinner } from '@/components/ui';
import { useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';
import type { DealerDailyCn } from '@/lib/types';

interface Ledger {
  month: string;
  scans: { id: string; scannedAt: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; points: number; painterName: string | null; productName: string | null; packSize: string | null; batchNumber: string | null }[];
  creditNotes: DealerDailyCn[];
  totals: { validScans: number; totalCashPaid: number; cnEligibleAmount: number; cnApprovedAmount: number | null; cnPostedAmount: number; cnStatus: string; cnNumber: string | null };
}

/** Where a daily CN stands, in the dealer's words. */
function cnState(c: DealerDailyCn, today: string | null): { label: string; tone: 'ok' | 'warn' | 'info' | 'bad' | 'neutral' } {
  if (c.posted) return { label: 'Posted to ledger', tone: 'ok' };
  if (c.status === 'disputed') return { label: 'Under review', tone: 'bad' };
  if (c.status === 'draft' && today && c.date >= today) return { label: 'Collecting today', tone: 'info' };
  if (c.status === 'draft' || c.status === 'under_verification') return { label: 'Awaiting approval', tone: 'warn' };
  if (c.amount <= 0) return { label: 'Nothing to credit', tone: 'neutral' };
  return { label: 'Approved', tone: 'ok' };
}

/** PRD §4.2 #4 Dealer Coupon Ledger: every counter scan of a month, and the daily credit notes Orion owes back. */
export function CouponLedger() {
  // The month list depends on today's date, so it is built after mount (never during the static prerender).
  const [months, setMonths] = useState<string[]>([]);
  const [month, setMonth] = useState<string | null>(null);
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const d = new Date();
    const out = Array.from({ length: 12 }, (_, i) => new Date(d.getFullYear(), d.getMonth() - i, 1).toLocaleDateString('en-CA').slice(0, 7));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMonths(out);
    setMonth(out[0]);
    setToday(d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  }, []);
  const { data, error, reload } = useApi<Ledger>(month ? `/dealer/coupon-ledger?month=${month}` : null);
  const label = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

  return (
    <div className="space-y-3">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Month">
        {months.map((m) => (
          <button key={m} onClick={() => setMonth(m)} aria-pressed={month === m}
            className={`min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${month === m ? 'bg-navy text-mango' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}>{label(m)}</button>
        ))}
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {[
              ['Valid scans', num(data.totals.validScans)],
              ['Total cash paid', inr(data.totals.totalCashPaid)],
              ['CN eligible', inr(data.totals.cnEligibleAmount)],
              ['Credited to ledger', inr(data.totals.cnPostedAmount)],
            ].map(([k, v]) => (
              <Card key={k} className="p-3"><div className="text-xs font-semibold text-slate-500">{k}</div><div className="font-mono text-xl font-black text-navy">{v}</div></Card>
            ))}
          </div>

          <section aria-labelledby="daily-cns">
            <h2 id="daily-cns" className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">
              Daily credit notes{data.creditNotes.length ? ` (${data.creditNotes.length})` : ''}
            </h2>
            <Card>
              {data.creditNotes.length === 0 ? <p className="px-4 py-5 text-center text-sm text-slate-500">No credit notes in {label(data.month)} yet.</p> : (
                <ul className="divide-y divide-slate-100">
                  {data.creditNotes.map((c) => {
                    const st = cnState(c, today);
                    return (
                      <li key={c.cnNumber} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-navy">{c.periodLabel}</div>
                          <div className="truncate font-mono text-[11px] text-slate-500">{c.cnNumber} · {num(c.validScans)} scans</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-sm font-bold text-navy">{inr(c.amount)}</div>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </section>

          <section aria-labelledby="scans">
            <h2 id="scans" className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">Scans{data.scans.length ? ` (${data.scans.length})` : ''}</h2>
            <Card>
              {data.scans.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">No scans in {month ? label(month) : 'this month'}.</p> : (
                <ul className="divide-y divide-slate-100">
                  {data.scans.map((s) => (
                    <li key={s.id} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-navy">{s.painterName ?? '—'}</div>
                        <div className="text-xs text-slate-600">{s.productName ? `${s.productName} ${s.packSize}` : 'Unknown coupon'}</div>
                        <div className="font-mono text-[11px] text-slate-500">{s.serial}{s.batchNumber ? ` · ${s.batchNumber}` : ''}</div>
                        <div className="text-[11px] text-slate-400">{dateTime(s.scannedAt)}</div>
                      </div>
                      <div className="text-right">
                        {s.status === 'valid' ? <div className="font-mono font-bold text-navy">{inr(s.cashPaid)}</div> : <Badge tone="bad">{s.rejectionReason?.replace(/_/g, ' ') ?? 'rejected'}</Badge>}
                        {s.status === 'valid' && <div className="font-mono text-xs text-slate-500">{num(s.points)} pts</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
