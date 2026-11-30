'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, CopyButton, Empty, Input, PageHeader, Select, Spinner, statusTone, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, formatNum } from '@/lib/format';
import type { Batch } from '@/lib/types';

interface Code {
  id: string; serialNumber: string; token: string; status: string; batchNumber: string; batchStatus: string;
  productName: string; sku: string; cashValue: number; points: number; redeemedAt: string | null;
  redeemedByPainter: string | null; redeemedByDealer: string | null;
}
const PAGE_SIZE = 50;

export function Registry() {
  const params = useSearchParams();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [search, setSearch] = useState('');
  const [batchId, setBatchId] = useState(params.get('batchId') ?? '');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ codes: Code[]; total: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ batches: Batch[] }>('/admin/qr-batches').then((r) => setBatches(r.batches)).catch(() => undefined);
  }, []);

  useEffect(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (search.trim()) q.set('search', search.trim());
    if (batchId) q.set('batchId', batchId);
    if (status) q.set('status', status);
    const t = setTimeout(() => {
      api<{ codes: Code[]; total: number }>(`/admin/qr-codes?${q}`).then((r) => { setData(r); setError(''); }).catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [search, batchId, status, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader title="QR Inventory Registry" subtitle="Every coupon code issued, with live status and redemption proof" />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <Input placeholder="Serial (prefix) or full QR payload…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="max-w-sm font-mono" aria-label="Search serial or token" />
          <Select value={batchId} onChange={(e) => { setBatchId(e.target.value); setPage(1); }} className="max-w-64" aria-label="Batch">
            <option value="">All batches</option>
            {batches.map((b) => <option key={b.id} value={b.id}>{b.batchNumber} · {b.sku}</option>)}
          </Select>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="max-w-40" aria-label="Status">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="redeemed">Redeemed</option>
            <option value="blocked">Blocked</option>
          </Select>
          {data && <span className="ml-auto self-center text-xs text-slate-500">{formatNum(data.total)} codes</span>}
        </div>
        {!data ? <Spinner /> : data.codes.length === 0 ? <Empty>No codes match these filters.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Serial</th><th className={th}>QR payload</th><th className={th}>Batch</th><th className={th}>Product</th>
                  <th className={`${th} text-right`}>Cash / Pts</th><th className={th}>Status</th><th className={th}>Redemption proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.codes.map((c) => (
                  <tr key={c.id}>
                    <td className={`${td} whitespace-nowrap`}><span className="font-mono text-xs font-semibold">{c.serialNumber}</span> <CopyButton value={c.serialNumber} /></td>
                    <td className={`${td} whitespace-nowrap`}><span className="font-mono text-xs text-slate-500">{c.token.slice(0, 14)}…{c.token.slice(-6)}</span> <CopyButton value={c.token} /></td>
                    <td className={td}>
                      <div className="font-mono text-xs">{c.batchNumber}</div>
                      {c.batchStatus !== 'active' && <Badge tone={statusTone(c.batchStatus)}>batch {c.batchStatus}</Badge>}
                    </td>
                    <td className={td}><div>{c.productName}</div><div className="font-mono text-xs text-slate-500">{c.sku}</div></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatINR(c.cashValue)}<br /><span className="text-slate-500">{formatNum(c.points)} Pts</span></td>
                    <td className={td}><Badge tone={statusTone(c.status)}>{c.status}</Badge></td>
                    <td className={`${td} text-xs`}>
                      {c.redeemedAt ? (
                        <>
                          <div className="font-medium text-ink">{c.redeemedByPainter} <span className="text-slate-400">via</span> {c.redeemedByDealer}</div>
                          <div className="text-slate-500">{formatDateTime(c.redeemedAt)}</div>
                        </>
                      ) : <span className="text-slate-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > PAGE_SIZE && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3 text-xs">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</Button>
            <span className="text-slate-500">Page {page} of {formatNum(pages)}</span>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next →</Button>
          </div>
        )}
      </Card>
    </>
  );
}
