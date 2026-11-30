'use client';

import { useEffect, useState } from 'react';
import { Badge, Card, ErrorState, Spinner } from '@/components/ui';
import { useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';

interface Ledger {
  month: string;
  scans: { id: string; scannedAt: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; points: number; painterName: string | null; productName: string | null; packSize: string | null; batchNumber: string | null }[];
  totals: { validScans: number; totalCashPaid: number; cnEligibleAmount: number; cnApprovedAmount: number | null; cnStatus: string; cnNumber: string | null };
}
const CN_LABEL: Record<string, string> = {
  draft: 'Collecting scans', under_verification: 'With Orion Accounts', approved: 'Approved', exported_to_tally: 'Approved · in Tally',
  cn_issued: 'Credit note issued', reconciled: 'Reconciled', disputed: 'Disputed', closed: 'Closed',
};

/** PRD §4.2 #4 Dealer Coupon Ledger: every counter scan of a month and how much Orion owes back. */
export default function LedgerPage() {
  // The month list depends on today's date, so it is built after mount (never during the static prerender).
  const [months, setMonths] = useState<string[]>([]);
  const [month, setMonth] = useState<string | null>(null);
  useEffect(() => {
    const d = new Date();
    const out = Array.from({ length: 12 }, (_, i) => new Date(d.getFullYear(), d.getMonth() - i, 1).toLocaleDateString('en-CA').slice(0, 7));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMonths(out);
    setMonth(out[0]);
  }, []);
  const { data, error, reload } = useApi<Ledger>(month ? `/dealer/coupon-ledger?month=${month}` : null);
  const label = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

  return (
    <div className="space-y-3 p-4">
      <h1 className="text-xl font-extrabold text-navy">Coupon ledger</h1>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {months.map((m) => (
          <button key={m} onClick={() => setMonth(m)} aria-pressed={month === m}
            className={`min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${month === m ? 'bg-navy text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{label(m)}</button>
        ))}
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-2">
            {[
              ['Valid scans', num(data.totals.validScans)],
              ['Total cash paid', inr(data.totals.totalCashPaid)],
              ['CN eligible', inr(data.totals.cnEligibleAmount)],
              ['CN approved', data.totals.cnApprovedAmount == null ? '—' : inr(data.totals.cnApprovedAmount)],
            ].map(([k, v]) => (
              <Card key={k} className="p-3"><div className="text-xs font-semibold text-slate-500">{k}</div><div className="font-mono text-xl font-bold text-navy">{v}</div></Card>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-navy px-4 py-3 text-sm text-white">
            <span>Credit note {data.totals.cnNumber && <span className="font-mono">{data.totals.cnNumber}</span>}</span>
            <span className="font-semibold text-mango">{CN_LABEL[data.totals.cnStatus] ?? data.totals.cnStatus}</span>
          </div>
          <Card>
            {data.scans.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">No scans in {month ? label(month) : "this month"}.</p> : (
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
        </>
      )}
    </div>
  );
}
