'use client';

import Image from 'next/image';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Scan } from '@/app/(portal)/credit-notes/CnDetail';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, monthName } from '@/lib/format';
import type { CreditNote } from '@/lib/types';
import logoDark from '@/assets/logo-dark.webp';

const APPROVED = ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'];

/** Printable A4 Official Party Credit Note Statement. */
export function Statement() {
  const { id } = useParams<{ id: string }>();
  const [cn, setCn] = useState<CreditNote | null>(null);
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ creditNote: CreditNote }>(`/admin/credit-notes/${id}`).then((r) => setCn(r.creditNote)).catch((e) => setError(e.message));
    api<{ scans: Scan[] }>(`/admin/credit-notes/${id}/scans`).then((r) => setScans(r.scans)).catch((e) => setError(e.message));
  }, [id]);
  if (error) return <p className="p-8 text-bad">{error}</p>;
  if (!cn || !scans) return <p className="p-8 text-slate-400">Loading…</p>;
  const valid = scans.filter((s) => s.status === 'valid');
  const final = APPROVED.includes(cn.status);

  return (
    <div className="min-h-screen bg-slate-200 py-6 print:bg-white print:py-0">
      <style>{`@page { size: A4; margin: 12mm; }`}</style>
      <div className="no-print mx-auto mb-4 flex w-[210mm] justify-end">
        <button onClick={() => window.print()} className="h-9 rounded-md bg-mango px-4 font-semibold text-navy">Print statement</button>
      </div>
      <article className="mx-auto w-[210mm] bg-white p-[12mm] text-[10pt] text-ink shadow print:w-auto print:p-0 print:shadow-none">
        <header className="flex items-start justify-between border-b-2 border-navy pb-3">
          <div>
            <Image src={logoDark} alt="Orion Paints" unoptimized loading="eager" className="h-auto w-[36mm]" />
            <div className="mt-1 text-[8pt] text-slate-500">Head Office · Accounts Department</div>
          </div>
          <div className="text-right">
            <div className="text-base font-bold text-navy">PARTY CREDIT NOTE STATEMENT</div>
            <div className="font-mono text-[9pt]">{cn.cnNumber}</div>
            {!final && <div className="mt-1 inline-block rounded bg-amber-100 px-2 text-[8pt] font-bold text-amber-800">DRAFT — NOT APPROVED</div>}
          </div>
        </header>

        <section className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <div className="text-[8pt] font-semibold uppercase text-slate-500">Party</div>
            <div className="font-bold">{cn.dealerName}</div>
            <div>Dealer code {cn.dealerCode}</div>
            {cn.dealerAddress && <div>{cn.dealerAddress}</div>}
            <div>{cn.city}, {cn.state} · {cn.dealerPhone}</div>
          </div>
          <div className="text-right">
            <div><span className="text-slate-500">Reconciliation month:</span> {monthName(cn.month)}</div>
            <div><span className="text-slate-500">Status:</span> {cn.status.replace(/_/g, ' ').replace(/^cn /, 'CN ')}</div>
            {cn.tallyVoucherRef && <div><span className="text-slate-500">Tally voucher:</span> {cn.tallyVoucherRef}</div>}
          </div>
        </section>

        <p className="mt-4">
          This credit note reimburses the cash paid by the party to registered painters at its counter against genuine Orion Paints QR coupons,
          each verified and settled digitally at the time of scan. No physical coupons are returned; the scan record below is the proof.
        </p>

        <table className="mt-4 w-full border-collapse text-[8.5pt]">
          <thead>
            <tr className="border-y border-slate-400 bg-slate-100 text-left">
              <th className="px-1.5 py-1">#</th><th className="px-1.5 py-1">Date &amp; time</th><th className="px-1.5 py-1">QR serial</th>
              <th className="px-1.5 py-1">Painter</th><th className="px-1.5 py-1">Product</th><th className="px-1.5 py-1 text-right">Cash paid (₹)</th>
            </tr>
          </thead>
          <tbody>
            {valid.map((s, i) => (
              <tr key={s.id} className="border-b border-slate-200 [break-inside:avoid]">
                <td className="px-1.5 py-0.5">{i + 1}</td>
                <td className="whitespace-nowrap px-1.5 py-0.5">{formatDateTime(s.scannedAt)}</td>
                <td className="px-1.5 py-0.5 font-mono">{s.serial}</td>
                <td className="px-1.5 py-0.5">{s.painterName}</td>
                <td className="px-1.5 py-0.5">{s.sku} · {s.packSize}</td>
                <td className="px-1.5 py-0.5 text-right font-mono">{s.cashPaid.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className="ml-auto mt-4 w-80 text-[9.5pt]">
          <tbody className="font-mono">
            <tr><td className="py-0.5">Valid coupons ({cn.validScans})</td><td className="text-right">{formatINR(cn.totalCash)}</td></tr>
            <tr><td className="py-0.5 text-slate-500">Rejected scans ({cn.rejectedScans}) — not payable</td><td className="text-right text-slate-500">—</td></tr>
            <tr><td className="py-0.5">Adjustments{cn.adjustmentReason ? ` (${cn.adjustmentReason})` : ''}</td><td className="text-right">{formatINR(cn.adjustments)}</td></tr>
            <tr className="border-t-2 border-navy font-bold text-navy"><td className="py-1">Credit note amount</td><td className="text-right">{formatINR(cn.cnAmount)}</td></tr>
          </tbody>
        </table>

        <footer className="mt-16 grid grid-cols-3 gap-8 text-center text-[8.5pt] [break-inside:avoid]">
          {[
            ['Prepared / verified by', cn.verifiedByName],
            ['Approved by', cn.approvedByName],
            ['Received by (party)', null],
          ].map(([k, v]) => (
            <div key={k as string}>
              <div className="h-10 font-semibold">{v ?? ''}</div>
              <div className="border-t border-slate-500 pt-1 text-slate-600">{k}</div>
            </div>
          ))}
        </footer>
        <p className="mt-6 text-center text-[7.5pt] text-slate-400">Generated {new Date().toLocaleString('en-IN')} · Orion Paints Loyalty &amp; Supply Chain</p>
      </article>
    </div>
  );
}
