'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Card, ConfirmDialog, Empty, PageHeader, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatINR, formatNum } from '@/lib/format';
import type { Batch } from '@/lib/types';

type NextStatus = 'active' | 'paused' | 'blocked';
const VERB: Record<NextStatus, string> = { active: 'Activate', paused: 'Pause', blocked: 'Block' };

export default function BatchesPage() {
  const can = useCan();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ batch: Batch; status: NextStatus } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ batches: Batch[] }>('/admin/qr-batches').then((r) => setBatches(r.batches)).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function changeStatus() {
    if (!pending) return;
    setBusy(true);
    try {
      await api(`/admin/qr-batches/${pending.batch.id}/status`, { method: 'PATCH', body: { status: pending.status } });
      toast(`Batch ${pending.batch.batchNumber} is now ${pending.status}`);
      setPending(null);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const totals = (batches ?? []).reduce(
    (a, b) => ({ codes: a.codes + b.totalQrCount, redeemed: a.redeemed + b.redeemedCount, liability: a.liability + Number(b.totalCashLiability) }),
    { codes: 0, redeemed: 0, liability: 0 },
  );

  return (
    <>
      <PageHeader
        title="QR Batch Production"
        subtitle={batches ? `${formatNum(batches.length)} batch${batches.length === 1 ? "" : "es"} · ${formatNum(totals.codes)} codes · ${formatNum(totals.redeemed)} redeemed · ${formatINR(totals.liability, true)} max liability` : undefined}
        actions={can('qrBatches', 'edit') && <Link href="/qr-batches/new" className={buttonClass('primary')}>+ Generate New QR Batch</Link>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        {!batches ? <Spinner /> : batches.length === 0 ? <Empty>No QR batches yet. Generate the first one for an active SKU.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Batch</th><th className={th}>Product</th><th className={th}>Redeemed</th>
                  <th className={`${th} text-right`}>Per QR</th><th className={`${th} text-right`}>Total liability</th>
                  <th className={th}>Validity</th><th className={th}>Territory</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => {
                  const pct = b.totalQrCount ? (b.redeemedCount / b.totalQrCount) * 100 : 0;
                  const expired = b.expDate < new Date().toISOString().slice(0, 10);
                  return (
                    <tr key={b.id}>
                      <td className={td}>
                        <div className="font-mono text-xs font-semibold text-navy">{b.batchNumber}</div>
                        <div className="text-xs text-slate-500">{b.campaign ?? 'No campaign'}</div>
                      </td>
                      <td className={`${td} min-w-52`}>
                        <div className="font-medium">{b.productName}</div>
                        <div className="font-mono text-xs text-slate-500">{b.sku} · {b.packSize}</div>
                      </td>
                      <td className={`${td} min-w-36`}>
                        <div className="font-mono text-xs">{formatNum(b.redeemedCount)} / {formatNum(b.totalQrCount)}</div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-amber-brand" style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                      </td>
                      <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatINR(b.cashValuePerQr)}<br /><span className="text-slate-500">{formatNum(b.pointsPerQr)} Pts</span></td>
                      <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(b.totalCashLiability, true)}</td>
                      <td className={`${td} whitespace-nowrap text-xs`}>
                        {formatDate(b.mfgDate)} → {formatDate(b.expDate)}
                        {expired && <div className="font-semibold text-bad">Expired</div>}
                      </td>
                      <td className={td}>{b.region}</td>
                      <td className={td}><Badge tone={statusTone(b.status)}>{b.status}</Badge></td>
                      <td className={`${td} whitespace-nowrap`}>
                        <div className="flex justify-end gap-1">
                          {can('qrBatches', 'approve') && (['active', 'paused', 'blocked'] as NextStatus[]).filter((s) => s !== b.status).map((s) => (
                            <Button key={s} size="sm" variant="ghost" className={s === 'blocked' ? 'text-bad' : ''} onClick={() => setPending({ batch: b, status: s })}>{VERB[s]}</Button>
                          ))}
                          <Link href={`/print/stickers/${b.id}`} target="_blank" className={buttonClass('ghost', 'sm')}>Stickers</Link>
                          {can('qrBatches', 'export') && (
                            <a href={`/bff/api/admin/qr-batches/${b.id}/export-csv`} download className={buttonClass('ghost', 'sm')}>CSV</a>
                          )}
                          <Link href={`/qr-codes?batchId=${b.id}`} className={buttonClass('ghost', 'sm')}>Codes</Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!pending}
        title={`${pending ? VERB[pending.status] : ''} batch ${pending?.batch.batchNumber ?? ''}?`}
        tone={pending?.status === 'active' ? 'primary' : 'danger'}
        confirmLabel={pending ? `${VERB[pending.status]} batch` : ''}
        busy={busy}
        message={
          pending?.status === 'blocked' ? (
            <>Every unredeemed coupon in this batch will be <strong>refused at dealer counters immediately</strong>, and any scan attempt raises a fraud alert. Use this for QC holds or leaked stickers.</>
          ) : pending?.status === 'paused' ? (
            <>Unredeemed coupons will be refused at counters until the batch is activated again. No fraud alert is raised.</>
          ) : (
            <>Coupons in this batch become redeemable at dealer counters again.</>
          )
        }
        onConfirm={changeStatus}
        onClose={() => setPending(null)}
      />
    </>
  );
}
