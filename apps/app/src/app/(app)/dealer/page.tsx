'use client';

import Link from 'next/link';
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui';
import { signOut, useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';

interface Dashboard {
  dealer: { name: string; code: string; city: string; status: string; creditLimit: number; creditAvailable: number };
  month: string;
  painters: { total: number; active: number; kycPending: number; onHold: number };
  scans: { valid: number; rejected: number; cashLiability: number };
  creditNote: { cnNumber: string | null; status: string; amount: number };
  topPainters: { id: string; name: string; scans: number; litres: number }[];
  topSkus: { sku: string; name: string; packSize: string; scans: number }[];
  activeOrders: { id: string; orderNumber: string; status: string; grandTotal: number; dispatchDocket: string | null; createdAt: string }[];
}

const CN_LABEL: Record<string, string> = {
  draft: 'Collecting scans', under_verification: 'With Orion Accounts', approved: 'Approved', exported_to_tally: 'Approved · in Tally',
  cn_issued: 'Credit note issued', reconciled: 'Reconciled', disputed: 'Disputed', closed: 'Closed',
};

/** PRD §4.2 #1 Dealer Dashboard. */
export default function DealerHome() {
  const { data: d, error, reload } = useApi<Dashboard>('/dealer/dashboard');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!d) return <Spinner />;
  const monthLabel = new Date(`${d.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <div className="space-y-4 p-4">
      <Link href="/dealer/scan" className="flex items-center gap-4 rounded-3xl bg-mango p-5 text-navy shadow-lg active:bg-[#f0aa00]">
        <span aria-hidden className="grid h-14 w-14 place-items-center rounded-2xl bg-navy text-2xl text-mango">⌗</span>
        <span className="flex-1"><span className="block text-xl font-extrabold">Scan a coupon</span><span className="block text-sm text-navy/70">Pay the painter cash, then scan the bucket QR</span></span>
        <span aria-hidden className="text-2xl">›</span>
      </Link>

      <section className="rounded-3xl bg-navy p-5 text-white">
        <div className="text-sm text-white/70">{monthLabel} · coupon cash you are owed</div>
        <div className="mt-1 font-mono text-4xl font-extrabold text-mango">{inr(d.scans.cashLiability)}</div>
        <div className="mt-1 text-sm text-white/80">{num(d.scans.valid)} valid scans{d.scans.rejected ? ` · ${d.scans.rejected} rejected` : ''}</div>
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-white/10 px-3 py-2 text-sm">
          <span>Credit note {d.creditNote.cnNumber ? <span className="font-mono">{d.creditNote.cnNumber}</span> : ''}</span>
          <span className="font-semibold text-mango">{CN_LABEL[d.creditNote.status] ?? d.creditNote.status}</span>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Card className="p-3">
          <div className="text-xs font-semibold text-slate-500">Mapped painters</div>
          <div className="font-mono text-2xl font-bold text-navy">{num(d.painters.total)}</div>
          <div className="text-xs text-slate-500">{num(d.painters.active)} active · {num(d.painters.kycPending)} KYC pending</div>
        </Card>
        <Card className="p-3">
          <div className="text-xs font-semibold text-slate-500">Factory credit available</div>
          <div className="font-mono text-2xl font-bold text-navy">{inr(d.dealer.creditAvailable)}</div>
          <div className="text-xs text-slate-500">of {inr(d.dealer.creditLimit)} limit</div>
        </Card>
      </div>

      <Card>
        <div className="flex items-center justify-between px-4 pt-3"><h2 className="font-bold text-navy">Top painters this month</h2><Link href="/dealer/painters?tab=leaderboard" className="text-sm font-semibold text-amber-brand">Leaderboard</Link></div>
        {d.topPainters.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No scans yet this month.</p> : (
          <ol className="divide-y divide-slate-100">
            {d.topPainters.map((p, i) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-mango/20 font-mono text-sm font-bold text-navy">{i + 1}</span>
                <span className="flex-1 font-semibold">{p.name}</span>
                <span className="text-right font-mono text-sm"><b>{num(Math.round(p.litres))} L</b><span className="block text-xs text-slate-500">{p.scans} scans</span></span>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {d.topSkus.length > 0 && (
        <Card>
          <h2 className="px-4 pt-3 font-bold text-navy">Top-selling SKUs (scans)</h2>
          <ul className="divide-y divide-slate-100">
            {d.topSkus.map((s) => (
              <li key={s.sku} className="flex items-center justify-between px-4 py-2.5 text-sm"><span><span className="font-mono font-semibold">{s.sku}</span> {s.name} {s.packSize}</span><span className="font-mono font-bold">{s.scans}</span></li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between px-4 pt-3"><h2 className="font-bold text-navy">Active factory orders</h2><Link href="/dealer/orders" className="text-sm font-semibold text-amber-brand">Order stock</Link></div>
        {d.activeOrders.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No open orders.</p> : (
          <ul className="divide-y divide-slate-100">
            {d.activeOrders.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span><span className="font-mono font-semibold">{o.orderNumber}</span><span className="block text-xs text-slate-500">{dateTime(o.createdAt)}{o.dispatchDocket ? ` · LR ${o.dispatchDocket}` : ''}</span></span>
                <span className="text-right"><Badge tone={o.status === 'dispatched' ? 'info' : 'warn'}>{o.status}</Badge><span className="block font-mono text-xs">{inr(o.grandTotal)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="text-center"><Button variant="ghost" className="text-slate-500" onClick={signOut}>Sign out</Button></div>
    </div>
  );
}
