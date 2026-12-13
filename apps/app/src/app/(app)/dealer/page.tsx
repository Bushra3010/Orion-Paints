'use client';

import Link from 'next/link';
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui';
import type { DealerScheme } from '@/components/schemes';
import { Icon, type IconName } from '@/components/icons';
import { api, signOut, useApi } from '@/lib/api';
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

/** Painter schemes from HQ waiting for this dealer's approval. */
function SchemesCard() {
  const { data } = useApi<{ pending: DealerScheme[]; decided: DealerScheme[]; pendingCount: number }>('/dealer/schemes');
  const n = data?.pendingCount ?? 0;
  const live = data?.decided.filter((s) => s.decision === 'approved' && s.state !== 'ended').length ?? 0;
  return (
    <Link href="/dealer/schemes" className="press relative flex items-center gap-4 overflow-hidden rounded-3xl bg-white p-5 text-navy shadow-card ring-1 ring-black/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand">
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-brand" />
      <span aria-hidden className="relative grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand text-navy">
        <Icon name="gift" className="h-7 w-7" />
        {n > 0 && <span className="absolute -right-2 -top-2 grid h-6 min-w-6 place-items-center rounded-full bg-navy px-1.5 font-mono text-xs font-extrabold text-mango ring-2 ring-white">{n}</span>}
      </span>
      <span className="flex-1">
        <span className="block text-lg font-black">Painter schemes</span>
        <span className="block text-sm text-slate-600">
          {n > 0 ? `${n} new ${n === 1 ? 'scheme needs' : 'schemes need'} your approval` : 'Trips, gifts & tools from Orion for your painters'}
          {live > 0 ? ` · ${live} live` : ''}
        </span>
      </span>
      <Icon name="chevron" className="h-6 w-6 text-slate-400" />
    </Link>
  );
}

interface Note { id: string; kind: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

/** Payment reminders and order notices from Orion; unread ones stay on top until dismissed. */
function NoticesCard() {
  const { data, setData } = useApi<{ notifications: Note[]; unread: number }>('/dealer/notifications');
  const unread = data?.notifications.filter((n) => !n.readAt).slice(0, 3) ?? [];
  if (!unread.length) return null;
  async function dismiss() {
    await api('/dealer/notifications/read', { method: 'POST', body: { ids: unread.map((n) => n.id) } }).catch(() => undefined);
    setData((d) => d && { ...d, unread: 0, notifications: d.notifications.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })) });
  }
  return (
    <section className="rounded-3xl bg-rose-50 p-4 ring-1 ring-rose-200" aria-label="Notices from Orion">
      <ul className="space-y-2.5">
        {unread.map((n) => (
          <li key={n.id}>
            <div className="font-extrabold text-rose-900">{n.title}</div>
            <div className="text-sm text-rose-900/85">{n.body}</div>
            <div className="text-[11px] text-rose-900/60">{dateTime(n.createdAt)}</div>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <Link href="/dealer/ledger" className="press inline-flex min-h-11 items-center rounded-xl bg-navy px-4 text-sm font-bold text-mango">View my bills</Link>
        <Button variant="ghost" className="min-h-11 text-sm text-rose-900" onClick={dismiss}>Got it</Button>
      </div>
    </section>
  );
}

function StatIcon({ name, tone }: { name: IconName; tone: string }) {
  return <span aria-hidden className={`grid h-9 w-9 place-items-center rounded-xl ${tone}`}><Icon name={name} className="h-5 w-5" /></span>;
}

/** PRD §4.2 #1 Dealer Dashboard. */
export default function DealerHome() {
  const { data: d, error, reload } = useApi<Dashboard>('/dealer/dashboard');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!d) return <Spinner />;
  const monthLabel = new Date(`${d.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <div className="space-y-4 p-4">
      <Link href="/dealer/scan" className="press flex items-center gap-4 rounded-3xl bg-brand p-5 text-navy shadow-[0_14px_30px_-14px_rgb(255_106_0/0.8)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-navy">
        <span aria-hidden className="grid h-14 w-14 place-items-center rounded-2xl bg-navy text-mango"><Icon name="scan" className="h-7 w-7" /></span>
        <span className="flex-1"><span className="block text-xl font-black">Scan a coupon</span><span className="block text-sm font-medium text-navy/80">Pay the painter cash, then scan the bucket QR</span></span>
        <Icon name="chevron" className="h-6 w-6" />
      </Link>

      <NoticesCard />

      <SchemesCard />

      <section className="relative overflow-hidden rounded-3xl bg-navy p-5 text-white shadow-[0_18px_40px_-18px_rgb(11_11_15/0.8)]">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-brand" />
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amber-brand/30 blur-3xl" />
        <div className="relative text-xs font-bold uppercase tracking-[0.12em] text-white/65">{monthLabel} · coupon cash you are owed</div>
        <div className="relative mt-1 bg-brand bg-clip-text font-mono text-5xl font-black tracking-tight text-transparent">{inr(d.scans.cashLiability)}</div>
        <div className="relative mt-1 text-sm text-white/80">{num(d.scans.valid)} valid scans{d.scans.rejected ? ` · ${d.scans.rejected} rejected` : ''}</div>
        <div className="relative mt-4 flex items-center justify-between gap-2 rounded-2xl bg-white/[0.07] px-3 py-2.5 text-sm ring-1 ring-white/10">
          <span>Credit note {d.creditNote.cnNumber ? <span className="font-mono">{d.creditNote.cnNumber}</span> : ''}</span>
          <span className="font-semibold text-mango">{CN_LABEL[d.creditNote.status] ?? d.creditNote.status}</span>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Card className="p-3.5">
          <StatIcon name="users" tone="bg-amber-brand/15 text-orange-ink" />
          <div className="mt-2 text-xs font-semibold text-slate-600">Mapped painters</div>
          <div className="font-mono text-2xl font-black text-navy">{num(d.painters.total)}</div>
          <div className="text-xs text-slate-500">{num(d.painters.active)} active · {num(d.painters.kycPending)} KYC pending</div>
        </Card>
        <Card className="p-3.5">
          <StatIcon name="rupee" tone="bg-mango/30 text-navy" />
          <div className="mt-2 text-xs font-semibold text-slate-600">Factory credit available</div>
          <div className="font-mono text-2xl font-black text-navy">{inr(d.dealer.creditAvailable)}</div>
          <div className="text-xs text-slate-500">of {inr(d.dealer.creditLimit)} limit</div>
        </Card>
      </div>

      <Card>
        <div className="flex items-center justify-between px-4 pt-3"><h2 className="font-extrabold text-navy">Top painters this month</h2><Link href="/dealer/painters?tab=leaderboard" className="text-sm font-semibold text-orange-ink">Leaderboard</Link></div>
        {d.topPainters.length === 0 ? <p className="px-4 py-5 text-sm text-slate-500">No scans yet this month.</p> : (
          <ol className="divide-y divide-slate-100">
            {d.topPainters.map((p, i) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className={`grid h-8 w-8 place-items-center rounded-full font-mono text-sm font-black ${i === 0 ? 'bg-brand text-navy' : i < 3 ? 'bg-navy text-mango' : 'bg-slate-100 text-navy'}`}>{i + 1}</span>
                <span className="flex-1 font-semibold">{p.name}</span>
                <span className="text-right font-mono text-sm"><b>{num(Math.round(p.litres))} L</b><span className="block text-xs text-slate-500">{p.scans} scans</span></span>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {d.topSkus.length > 0 && (
        <Card>
          <h2 className="px-4 pt-3 font-extrabold text-navy">Top-selling SKUs (scans)</h2>
          <ul className="divide-y divide-slate-100">
            {d.topSkus.map((s) => (
              <li key={s.sku} className="flex items-center justify-between px-4 py-2.5 text-sm"><span><span className="font-mono font-semibold">{s.sku}</span> {s.name} {s.packSize}</span><span className="font-mono font-bold">{s.scans}</span></li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between px-4 pt-3"><h2 className="font-extrabold text-navy">Active factory orders</h2><Link href="/dealer/orders" className="text-sm font-semibold text-orange-ink">Order stock</Link></div>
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
