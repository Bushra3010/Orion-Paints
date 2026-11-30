'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, Spinner, statusTone, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatNum } from '@/lib/format';
import { CATEGORY_ICON, imageSrc, type RewardOrder } from '@/lib/types';

type Filter = 'open' | 'confirmed' | 'processing' | 'dispatched' | 'delivered' | 'cancelled' | 'all';
interface ListResponse { orders: RewardOrder[]; total: number; page: number; pageSize: number; statusCounts: { status: string; n: number; points: number }[] }

export function RewardOrders() {
  const [filter, setFilter] = useState<Filter>('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ status: filter, page: String(page), pageSize: '50' });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/reward-orders?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter, search, page]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const count = (s: string) => data?.statusCounts.find((c) => c.status === s)?.n ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="px-3 pt-2">
          <Tabs value={filter} onChange={(v) => { setFilter(v); setPage(1); }} tabs={[
            { value: 'open', label: `Open (${count('confirmed') + count('processing') + count('dispatched')})` },
            { value: 'confirmed', label: `New (${count('confirmed')})` },
            { value: 'processing', label: `Processing (${count('processing')})` },
            { value: 'dispatched', label: `Dispatched (${count('dispatched')})` },
            { value: 'delivered', label: `Delivered (${count('delivered')})` },
            { value: 'cancelled', label: `Cancelled (${count('cancelled')})` },
            { value: 'all', label: 'All' },
          ]} />
        </div>
        <div className="flex gap-2 p-3">
          <Input placeholder="Order #, painter, mobile or tracking…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="max-w-sm" aria-label="Search reward orders" />
          {data && <span className="ml-auto self-center text-xs text-slate-500">{formatNum(data.total)} orders</span>}
        </div>
        {!data ? <Spinner /> : data.orders.length === 0 ? <Empty>No reward orders here.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Order</th><th className={th}>Painter</th><th className={th}>Items</th><th className={`${th} text-right`}>Points</th>
                  <th className={th}>Ship to</th><th className={th}>Tracking</th><th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.orders.map((o) => (
                  <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(o.id)}>
                    <td className={td}><button className="font-mono text-xs font-semibold text-navy hover:underline">{o.orderNumber}</button><div className="text-[11px] text-slate-500">{formatDateTime(o.createdAt)}</div></td>
                    <td className={`${td} min-w-40`}><div className="font-medium">{o.painterName}</div><div className="font-mono text-xs text-slate-500">{o.painterPhone}</div></td>
                    <td className={`${td} min-w-48 text-xs`}>{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</td>
                    <td className={`${td} text-right font-mono`}>{formatNum(o.totalPoints)}</td>
                    <td className={`${td} text-xs`}>{o.painterCity}{o.pincode && <span className="font-mono text-slate-500"> · {o.pincode}</span>}</td>
                    <td className={`${td} font-mono text-xs`}>{o.trackingNumber ? `${o.carrier} ${o.trackingNumber}` : '—'}</td>
                    <td className={td}><Badge tone={o.status === 'confirmed' ? 'warn' : statusTone(o.status)}>{o.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3 text-xs">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</Button>
            <span className="text-slate-500">Page {page} of {pages}</span>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next →</Button>
          </div>
        )}
      </Card>
      {openId && <RewardOrderDetail id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </>
  );
}

const STEPS = ['confirmed', 'processing', 'dispatched', 'delivered'] as const;

function RewardOrderDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [o, setO] = useState<RewardOrder | null>(null);
  const [mode, setMode] = useState<'none' | 'dispatch' | 'cancel'>('none');
  const [carrier, setCarrier] = useState('Delhivery');
  const [tracking, setTracking] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ order: RewardOrder }>(`/admin/reward-orders/${id}`).then((r) => setO(r.order)).catch((e) => setError(e.message));
  }, [id]);

  async function update(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: RewardOrder }>(`/admin/reward-orders/${id}`, { method: 'PATCH', body });
      setO(r.order);
      setMode('none');
      toast(done);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const submitDispatch = (e: FormEvent) => { e.preventDefault(); update({ status: 'dispatched', carrier, trackingNumber: tracking }, 'Dispatched · tracking visible in the Painter App'); };
  const submitCancel = (e: FormEvent) => { e.preventDefault(); update({ status: 'cancelled', cancelReason: reason }, 'Order cancelled · points refunded'); };
  const stepIdx = o ? STEPS.indexOf(o.status as (typeof STEPS)[number]) : -1;

  return (
    <Modal open wide title={o ? `Reward order ${o.orderNumber}` : 'Reward order'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!o ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-navy">{o.painterName} <span className="font-mono text-sm font-normal text-slate-500">{o.painterPhone}</span></div>
              <div className="mt-1 text-xs text-slate-600">Ship to <b>{o.recipientName}</b> ({o.recipientPhone}) · {o.shippingAddress} — <span className="font-mono">{o.pincode}</span></div>
              <div className="mt-0.5 text-xs text-slate-500">Placed {formatDateTime(o.createdAt)}</div>
            </div>
            <Badge tone={statusTone(o.status)}>{o.status}</Badge>
          </div>

          {o.status === 'cancelled' ? (
            <Alert tone="warn">Cancelled {formatDateTime(o.cancelledAt)} — {o.cancelReason}. {formatNum(o.totalPoints)} points were refunded and stock restored.</Alert>
          ) : (
            <ol className="grid grid-cols-4 gap-1 text-center text-[11px]">
              {STEPS.map((s, i) => {
                const ts = [o.createdAt, o.processingAt, o.dispatchedAt, o.deliveredAt][i];
                return (
                  <li key={s} className={`rounded-md px-1 py-2 ${i <= stepIdx ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-400'}`}>
                    <div className="font-semibold capitalize">{s}</div><div>{i <= stepIdx && ts ? formatDateTime(ts) : '—'}</div>
                  </li>
                );
              })}
            </ol>
          )}
          {o.trackingNumber && <div className="text-xs">Courier: <b>{o.carrier}</b> · tracking <span className="font-mono font-semibold">{o.trackingNumber}</span></div>}

          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {o.items.map((i) => {
              const src = imageSrc(i.imageUrl);
              return (
                <li key={i.productId} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded bg-slate-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span aria-hidden>{CATEGORY_ICON[i.category] ?? '🎁'}</span>}
                  </div>
                  <div className="flex-1"><div className="font-medium">{i.name}</div><div className="text-xs text-slate-500">{i.quantity} × {formatNum(i.pointsPrice)} Pts</div></div>
                  <div className="font-mono font-semibold">{formatNum(i.lineTotal)} Pts</div>
                </li>
              );
            })}
            <li className="flex justify-between bg-slate-50 px-3 py-2 font-mono text-sm font-bold text-navy"><span>Total deducted</span><span>{formatNum(o.totalPoints)} Pts</span></li>
          </ul>

          {can('lifeStore', 'edit') && !['cancelled', 'delivered'].includes(o.status) && mode === 'none' && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {o.status === 'confirmed' && <Button variant="primary" disabled={busy} onClick={() => update({ status: 'processing' }, 'Order moved to processing')}>Start processing</Button>}
              {['confirmed', 'processing'].includes(o.status) && <Button variant={o.status === 'processing' ? 'primary' : 'secondary'} onClick={() => setMode('dispatch')}>Dispatch…</Button>}
              {o.status === 'dispatched' && <Button variant="primary" disabled={busy} onClick={() => update({ status: 'delivered' }, 'Marked delivered')}>Mark delivered</Button>}
              {can('lifeStore', 'approve') && ['confirmed', 'processing'].includes(o.status) && <Button variant="ghost" className="ml-auto text-bad" onClick={() => setMode('cancel')}>Cancel &amp; refund…</Button>}
            </div>
          )}
          {mode === 'dispatch' && (
            <form onSubmit={submitDispatch} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="Courier" className="w-44"><Input required minLength={2} value={carrier} onChange={(e) => setCarrier(e.target.value)} /></Field>
              <Field label="Tracking number" className="w-52"><Input required minLength={3} autoFocus value={tracking} onChange={(e) => setTracking(e.target.value)} className="font-mono" /></Field>
              <Button type="submit" variant="primary" disabled={busy}>Confirm dispatch</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
          {mode === 'cancel' && (
            <form onSubmit={submitCancel} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="Reason for cancelling" className="min-w-64 flex-1"><Input required minLength={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Button type="submit" variant="danger" disabled={busy}>Cancel &amp; refund {formatNum(o.totalPoints)} Pts</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
