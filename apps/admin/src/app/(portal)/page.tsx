'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Badge, Card, Empty, PageHeader, Spinner, statusTone, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, formatNum } from '@/lib/format';

interface Overview {
  kpis: {
    qrGenerated: number; liveBatches: number; validScans: number; totalScans: number; monthCashLiability: number;
    pointsIssued: number; activePainters: number; activeDealers: number; pendingCnAmount: number; openHighSeverityAlerts: number; monthLabel: string;
    openFactoryOrders: number; openRewardOrders: number; kawachToForward: number; kawachWithInsurer: number; kycPending: number;
  };
  recentAlerts: { id: string; type: string; severity: number; targetEntity: string; details: string; createdAt: string; dealerName: string | null }[];
  recentScans: { id: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; points: number; scannedAt: string; dealerName: string; painterName: string | null }[];
}

function Kpi({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 ${accent ? 'border-mango bg-mango/10' : 'border-slate-200 bg-white'}`}>
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1.5 font-mono text-2xl font-bold text-navy">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

const REASONS: Record<string, string> = {
  already_redeemed: 'Already redeemed', batch_blocked: 'Blocked batch', batch_paused: 'Paused batch', invalid_qr: 'Invalid QR',
  batch_expired: 'Expired', region_mismatch: 'Wrong territory', painter_on_hold: 'Painter on hold', kyc_rejected: 'KYC rejected',
  dealer_on_hold: 'Dealer on hold', painter_not_mapped: 'Painter not mapped', painter_not_found: 'Unknown painter', qr_blocked: 'QR blocked',
};

export default function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<Overview>('/admin/overview').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  const k = data.kpis;
  const validity = k.totalScans ? Math.round((k.validScans / k.totalScans) * 1000) / 10 : 0;

  return (
    <>
      <PageHeader title="Executive Overview" subtitle={`Live programme health · ${k.monthLabel}`} />

      {k.openHighSeverityAlerts > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-rose-800">
          <span><strong>{k.openHighSeverityAlerts} high-severity fraud alert{k.openHighSeverityAlerts > 1 ? 's' : ''}</strong> waiting for review.</span>
          <span className="text-xs">Fraud &amp; Risk Center arrives in Phase 4 — latest alerts are listed below.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Kpi label="Total QRs generated" value={formatNum(k.qrGenerated)} sub={`${formatNum(k.liveBatches)} live batch${k.liveBatches === 1 ? '' : 'es'}`} />
        <Kpi label="Valid scans reconciled" value={formatNum(k.validScans)} sub={`${validity}% validity of ${formatNum(k.totalScans)} scans`} />
        <Kpi label={`Coupon cash liability · ${k.monthLabel}`} value={formatINR(k.monthCashLiability, true)} sub="Cash paid by dealers this month" />
        <Kpi label="Reward points issued" value={`${formatNum(k.pointsIssued)} Pts`} />
        <Kpi label="Active field network" value={`${formatNum(k.activePainters)} / ${formatNum(k.activeDealers)}`} sub="Painters / dealers" />
        <Kpi label="Pending CN approval" value={formatINR(k.pendingCnAmount, true)} sub="Draft + under verification" accent />
      </div>

      <div className="mt-6 grid gap-5 xl:grid-cols-[1fr_420px]">
        <Card title="Latest counter scans" action={<Link href="/qr-codes" className="text-xs font-semibold text-amber-brand hover:underline">QR registry →</Link>}>
          {data.recentScans.length === 0 ? <Empty>No counter scans yet.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50"><tr><th className={th}>Time</th><th className={th}>Serial</th><th className={th}>Dealer</th><th className={th}>Painter</th><th className={th}>Result</th><th className={`${th} text-right`}>Cash</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentScans.map((s) => (
                    <tr key={s.id}>
                      <td className={`${td} whitespace-nowrap text-slate-500`}>{formatDateTime(s.scannedAt)}</td>
                      <td className={`${td} font-mono text-xs`}>{s.serial}</td>
                      <td className={td}>{s.dealerName}</td>
                      <td className={td}>{s.painterName ?? '—'}</td>
                      <td className={td}>{s.status === 'valid' ? <Badge tone="ok">valid</Badge> : <Badge tone={statusTone(s.status)}>{REASONS[s.rejectionReason ?? ''] ?? s.status}</Badge>}</td>
                      <td className={`${td} text-right font-mono`}>{s.status === 'valid' ? formatINR(s.cashPaid, true) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Open risk alerts">
          {data.recentAlerts.length === 0 ? <Empty>No open alerts.</Empty> : (
            <ul className="divide-y divide-slate-100">
              {data.recentAlerts.map((a) => (
                <li key={a.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold capitalize text-ink">{a.type.replace(/_/g, ' ')}</span>
                    <Badge tone={a.severity >= 85 ? 'bad' : 'warn'}>Sev {a.severity}</Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">{a.dealerName ?? '—'} · {formatDateTime(a.createdAt)}</div>
                  <div className="mt-1 line-clamp-2 text-xs text-slate-600">{a.details}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        {[
          { href: '/dealers', title: 'Dealer Consumption (Maal Khapat)', text: 'Litres moved per dealer and SKU, with product gaps' },
          { href: '/orders', title: 'Order Management Hub', text: k ? `${formatNum(k.openFactoryOrders)} open factory orders · ${formatNum(k.openRewardOrders)} Life Store orders to fulfil` : 'Factory and Life Store orders' },
          { href: '/kawach', title: 'Suraksha Kawach Desk', text: k ? `${formatNum(k.kawachToForward)} to forward · ${formatNum(k.kawachWithInsurer)} with insurer · ${formatNum(k.kycPending)} KYC pending` : 'Painter insurance applications' },
        ].map((q) => (
          <Link key={q.href} href={q.href} className="group rounded-lg border border-slate-200 bg-white p-4 transition-colors hover:border-mango">
            <div className="font-semibold text-navy group-hover:text-amber-brand">{q.title} →</div>
            <div className="mt-1 text-xs text-slate-500">{q.text}</div>
          </Link>
        ))}
      </div>
    </>
  );
}
