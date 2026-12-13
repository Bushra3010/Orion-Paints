'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PickedLines, ProductPicker, type PickedLine } from '@/components/ProductPicker';
import { useCan, useStaff } from '@/components/session';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Segmented, Spinner, statusTone, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, formatNum } from '@/lib/format';
import type { CatalogFamily, FactoryOrder, OrderEvent } from '@/lib/types';
import { PlaceOrder } from './PlaceOrder';
import { RewardOrders } from './RewardOrders';

type Filter = 'open' | 'backorder' | 'submitted' | 'processing' | 'dispatched' | 'delivered' | 'cancelled' | 'all';
interface ListResponse { orders: FactoryOrder[]; total: number; page: number; pageSize: number; statusCounts: { status: string; n: number; value: number }[] }

/** Module 3: Order Management Hub — factory bulk orders and Life Store reward orders. */
export default function OrdersPage() {
  const can = useCan();
  const [view, setView] = useState<'factory' | 'life-store'>('factory');
  // Staff with only Life Store access land on that sub-view.
  const showFactory = can('orders', 'view') || !can('lifeStore', 'view');
  const current = showFactory ? view : 'life-store';
  return (
    <>
      <PageHeader title="Order Management Hub"
        subtitle={current === 'factory' ? 'Dealer bulk orders to the Orion factory · status and dispatch dockets' : 'Painter Life Store redemptions · fulfilment, courier and tracking'}
        actions={showFactory && can('lifeStore', 'view') && (
          <Segmented label="Order type" value={current} onChange={setView}
            options={[{ value: 'factory', label: 'Factory Bulk Orders' }, { value: 'life-store', label: 'Life Store Reward Orders' }]} />
        )} />
      {current === 'factory' ? <FactoryOrders /> : <RewardOrders />}
    </>
  );
}

const PLACED_BY: Record<string, string> = { dealer: 'Dealer', salesman: 'Salesman', admin: 'HQ' };

function FactoryOrders() {
  const can = useCan();
  const staff = useStaff();
  const canPlace = Boolean(staff?.is_salesman) || can('orders', 'edit');
  const [placing, setPlacing] = useState(false);
  const [filter, setFilter] = useState<Filter>('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    // Arriving from the salesman desk's "Place order" button.
    const q = new URLSearchParams(window.location.search);
    if (q.get('place') !== '1' && !q.get('search')) return;
    const t = setTimeout(() => {
      if (q.get('place') === '1') setPlacing(true);
      if (q.get('search')) { setSearch(q.get('search')!); setFilter('all'); }
    });
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ status: filter, page: String(page), pageSize: '50' });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/orders?${q}`));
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
  const open = count('submitted') + count('processing') + count('dispatched') + count('backorder');
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="px-3 pt-2">
          <Tabs value={filter} onChange={(v) => { setFilter(v); setPage(1); }} tabs={[
            { value: 'open', label: `Open (${open})` },
            { value: 'submitted', label: `New (${count('submitted')})` },
            { value: 'backorder', label: `Pending stock (${count('backorder')})` },
            { value: 'processing', label: `Processing (${count('processing')})` },
            { value: 'dispatched', label: `Dispatched (${count('dispatched')})` },
            { value: 'delivered', label: `Delivered (${count('delivered')})` },
            { value: 'cancelled', label: `Cancelled (${count('cancelled')})` },
            { value: 'all', label: 'All' },
          ]} />
        </div>
        <div className="flex gap-2 p-3">
          <Input placeholder="Order #, dealer, code or docket…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="max-w-sm" aria-label="Search orders" />
          {data && <span className="ml-auto self-center text-xs text-slate-500">{formatNum(data.total)} orders</span>}
          {canPlace && <Button variant="primary" onClick={() => setPlacing(true)}>+ Place order for dealer</Button>}
        </div>
        {!data ? <Spinner /> : data.orders.length === 0 ? <Empty>No orders here.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Order</th><th className={th}>Dealer</th><th className={th}>Placed</th><th className={th}>By</th><th className={`${th} text-right`}>Lines</th>
                  <th className={`${th} text-right`}>Grand total</th><th className={th}>Terms</th><th className={th}>Docket</th><th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.orders.map((o) => (
                  <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(o.id)}>
                    <td className={td}><button className="font-mono text-xs font-semibold text-navy hover:underline">{o.orderNumber}</button>{o.repeatOf && <div className="text-[11px] text-slate-500">Repeat order</div>}{o.backorderOfNumber && <div className="text-[11px] text-slate-500">Back-order of {o.backorderOfNumber}</div>}</td>
                    <td className={`${td} min-w-48`}><div className="font-medium">{o.dealerName}</div><div className="font-mono text-xs text-slate-500">{o.dealerCode} · {o.dealerCity}</div></td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(o.createdAt)}</td>
                    <td className={`${td} text-xs`}>
                      <Badge tone={o.placedByType === 'dealer' ? 'neutral' : o.placedByType === 'salesman' ? 'info' : 'warn'}>{PLACED_BY[o.placedByType] ?? o.placedByType}</Badge>
                      {o.placedByType !== 'dealer' && o.placedByName && <div className="mt-0.5 max-w-28 truncate text-[11px] text-slate-500">{o.placedByName}</div>}
                    </td>
                    <td className={`${td} text-right font-mono`}>{o.lineCount}{o.additionCount > 0 && <div className="font-sans text-[11px] text-sky-700">+{o.additionCount} added</div>}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(o.grandTotal, true)}</td>
                    <td className={`${td} text-xs`}>{o.paymentTerms}</td>
                    <td className={`${td} font-mono text-xs`}>{o.dispatchDocket ?? '—'}</td>
                    <td className={td}><Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge></td>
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
      {openId && <OrderDetail key={openId} id={openId} onClose={() => setOpenId(null)} onChanged={load} onOpen={setOpenId} />}
      {placing && <PlaceOrder onClose={() => setPlacing(false)} onPlaced={(o) => { setPlacing(false); load(); setOpenId(o.id); }} />}
    </>
  );
}

const EVENT_LABEL: Record<string, string> = {
  placed: 'Order placed', items_added: 'Products added', status_processing: 'Processing started', status_dispatched: 'Dispatched',
  status_submitted: 'Released to factory', status_cancelled: 'Cancelled', delivery_confirmed: 'Delivery confirmed by dealer',
  delivery_recorded_by_hq: 'Delivery recorded by HQ', split: 'Part fulfilled · rest to back-order', backorder: 'Parked as pending stock',
  backorder_created: 'Back-order created',
};
const WHO: Record<string, string> = { dealer: 'Dealer', salesman: 'Salesman', admin: 'HQ', system: 'System' };

function History({ events }: { events: OrderEvent[] }) {
  if (!events.length) return null;
  return (
    <div>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Order history</h4>
      <ol className="space-y-1.5 border-l-2 border-slate-200 pl-3 text-xs">
        {events.map((e) => {
          const d = e.details ?? {};
          const items = (d.items as { name: string; base: string | null; packSize: string; quantity: number }[] | undefined) ?? [];
          return (
            <li key={e.id}>
              <span className="font-semibold text-navy">{EVENT_LABEL[e.event] ?? e.event.replace(/_/g, ' ')}</span>
              <span className="text-slate-500"> · {formatDateTime(e.createdAt)} · {e.actorName ?? '—'} ({WHO[e.actorType] ?? e.actorType})</span>
              {items.length > 0 && <div className="text-slate-600">{items.map((i) => `${i.quantity} × ${i.name}${i.base ? ` ${i.base}` : ''} ${i.packSize}`).join(', ')} · +{formatINR(Number(d.added))}</div>}
              {typeof d.docket === 'string' && <div className="text-slate-600">Docket {d.docket}{typeof d.carrier === 'string' ? ` · ${d.carrier}` : ''}</div>}
              {typeof d.note === 'string' && d.note && <div className="text-slate-600">“{d.note}”</div>}
              {typeof d.reason === 'string' && <div className="text-slate-600">Reason: {d.reason}</div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const STEPS = ['submitted', 'processing', 'dispatched', 'delivered'] as const;
const statusLabel = (s: string) => (s === 'backorder' ? 'pending stock' : s);

function OrderDetail({ id, onClose, onChanged, onOpen }: { id: string; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  const can = useCan();
  const staff = useStaff();
  const [o, setO] = useState<FactoryOrder | null>(null);
  const [mode, setMode] = useState<'none' | 'dispatch' | 'cancel' | 'split' | 'add' | 'deliver'>('none');
  const [families, setFamilies] = useState<CatalogFamily[] | null>(null);
  const [addLines, setAddLines] = useState<PickedLine[]>([]);
  const [deliveryNote, setDeliveryNote] = useState('');
  const [fulfil, setFulfil] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [docket, setDocket] = useState('');
  const [carrier, setCarrier] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ order: FactoryOrder }>(`/admin/orders/${id}`).then((r) => setO(r.order)).catch((e) => setError(e.message));
  }, [id]);

  async function update(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: FactoryOrder }>(`/admin/orders/${id}`, { method: 'PATCH', body });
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
  const submitDispatch = (e: FormEvent) => { e.preventDefault(); update({ status: 'dispatched', dispatchDocket: docket, carrier: carrier || undefined }, 'Order dispatched'); };
  async function submitSplit(e: FormEvent) {
    e.preventDefault();
    if (!o?.items) return;
    setBusy(true);
    setError('');
    try {
      const items = o.items.map((i) => ({ itemId: i.id, fulfilQuantity: Math.max(0, Math.min(i.quantity, Math.floor(Number(fulfil[i.id] ?? i.quantity) || 0))) }));
      const r = await api<{ order: FactoryOrder; backorder: FactoryOrder | null }>(`/admin/orders/${id}/split`, { method: 'POST', body: { items, note: note.trim() || undefined } });
      setO(r.order);
      setMode('none');
      toast(r.backorder ? `Remaining quantity moved to ${r.backorder.orderNumber} (pending stock)` : 'Whole order parked as pending stock');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const startSplit = () => { setFulfil(Object.fromEntries((o?.items ?? []).map((i) => [i.id, String(i.quantity)]))); setNote(''); setMode('split'); };
  const submitCancel = (e: FormEvent) => { e.preventDefault(); update({ status: 'cancelled', cancelReason: reason }, 'Order cancelled · credit released'); };
  const submitDeliver = (e: FormEvent) => { e.preventDefault(); update({ status: 'delivered', deliveryNote }, 'Delivery recorded for the dealer'); };
  function startAdd() {
    setAddLines([]);
    setNote('');
    setMode('add');
    if (!families) api<{ families: CatalogFamily[] }>('/admin/orders/catalog').then((r) => setFamilies(r.families)).catch((e) => setError(e.message));
  }
  async function submitAdd() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: FactoryOrder }>(`/admin/orders/${id}/items`, { method: 'POST', body: {
        items: addLines.map((l) => ({ productId: l.productId, quantity: l.quantity, ...(l.unitPrice !== undefined ? { unitPrice: l.unitPrice } : {}) })),
        note: note.trim() || undefined,
      } });
      setO(r.order);
      setMode('none');
      toast(`${addLines.length} product${addLines.length === 1 ? '' : 's'} added · new total ${formatINR(r.order.grandTotal)}`);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const stepIdx = o ? STEPS.indexOf(o.status as (typeof STEPS)[number]) : -1;
  // Salesmen never change status; they can add products for their own dealers.
  const canEdit = can('orders', 'edit') && !staff?.is_salesman;
  const canAdd = Boolean(staff?.is_salesman) || can('orders', 'edit');
  const volume = o?.items?.reduce((a, i) => { if (i.unit === 'Kg') a.kg += i.quantity * i.packVolume; else a.l += i.quantity * i.packVolume; return a; }, { l: 0, kg: 0 });

  return (
    <Modal open wide title={o ? `Order ${o.orderNumber}` : 'Order'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!o ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-navy">{o.dealerName}</div>
              <div className="text-xs text-slate-500">{o.dealerCode} · {o.deliveryAddress}</div>
              <div className="mt-1 text-xs text-slate-500">Placed {formatDateTime(o.createdAt)} by <b>{o.placedByName ?? o.dealerName}</b> ({PLACED_BY[o.placedByType] ?? o.placedByType}) · {o.paymentTerms}</div>
            </div>
            <Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge>
          </div>

          {o.status === 'backorder' && (
            <Alert tone="warn">
              Pending stock{o.backorderOfNumber && <> — remaining quantity from <button className="font-mono font-semibold underline" onClick={() => onOpen(o.backorderOf!)}>{o.backorderOfNumber}</button></>}.
              The dealer can see it in their app; its credit stays reserved. Release it to the factory once inventory is available.
              {o.revisionNote && <div className="mt-1 text-xs">Note: {o.revisionNote}</div>}
            </Alert>
          )}
          {o.backorders && o.backorders.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">Back-orders:</span>
              {o.backorders.map((b) => (
                <button key={b.id} onClick={() => onOpen(b.id)} className="rounded-md bg-amber-50 px-2 py-1 font-mono font-semibold text-navy hover:underline">
                  {b.orderNumber} · {formatINR(b.grandTotal, true)} · {statusLabel(b.status)}
                </button>
              ))}
            </div>
          )}
          {o.revisionNote && o.status !== 'backorder' && <div className="text-xs text-slate-500">Revision note: {o.revisionNote}</div>}

          {o.status === 'cancelled' ? (
            <Alert tone="warn">Cancelled {formatDateTime(o.cancelledAt)} — {o.cancelReason}. Credit was released to the dealer.</Alert>
          ) : o.status === 'backorder' ? null : (
            <ol className="grid grid-cols-4 gap-1 text-center text-[11px]">
              {STEPS.map((s, i) => {
                const ts = [o.createdAt, o.processingAt, o.dispatchedAt, o.deliveredAt][i];
                return (
                  <li key={s} className={`rounded-md px-1 py-2 ${i <= stepIdx ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-400'}`}>
                    <div className="font-semibold capitalize">{s}</div>
                    <div>{i <= stepIdx && ts ? formatDateTime(ts) : '—'}</div>
                  </li>
                );
              })}
            </ol>
          )}
          {o.dispatchDocket && <div className="text-xs">Docket / LR: <span className="font-mono font-semibold">{o.dispatchDocket}</span>{o.carrier && ` · ${o.carrier}`}</div>}
          {o.status === 'dispatched' && <Alert tone="warn">Dispatched — waiting for the dealer to confirm receipt in their app (OTP or signature). Dispatch alone does not mark the order delivered.</Alert>}
          {o.status === 'delivered' && (
            o.deliveryConfirmedVia ? (
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900 ring-1 ring-emerald-200">
                <div>
                  <div className="font-semibold">
                    {o.deliveryConfirmedVia === 'hq' ? 'Delivery recorded by HQ' : `Received — confirmed by the dealer with ${o.deliveryConfirmedVia === 'otp' ? 'OTP on the registered mobile' : 'a signature'}`}
                  </div>
                  <div>{formatDateTime(o.deliveryConfirmedAt)} · login: {o.deliveryConfirmedByName}{o.deliveryReceiverName ? ` · received by ${o.deliveryReceiverName}` : ''}</div>
                  {o.deliveryNote && <div>Note: {o.deliveryNote}</div>}
                </div>
                {o.deliverySignature && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.deliverySignature} alt="Dealer signature" className="h-16 rounded bg-white ring-1 ring-emerald-200" />
                )}
              </div>
            ) : <div className="text-xs text-slate-500">Marked delivered {formatDateTime(o.deliveredAt)} (before dealer confirmations were recorded).</div>
          )}

          <table className="w-full text-xs">
            <thead className="bg-slate-50"><tr><th className={th}>SKU</th><th className={`${th} text-right`}>Qty</th>{mode === 'split' && <><th className={`${th} text-right`}>Fulfil now</th><th className={`${th} text-right`}>To pending</th></>}<th className={`${th} text-right`}>Dealer price</th><th className={`${th} text-right`}>Line total</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {o.items!.map((i) => (
                <tr key={i.id}>
                  <td className={td}>
                    <span className="font-mono font-semibold">{i.sku}</span> <span className="text-slate-500">{i.name}{i.base ? ` · ${i.base}` : ''} · {i.packSize}</span>
                    {i.isAddition && (
                      <div className="mt-0.5 text-[11px] text-sky-700">
                        <Badge tone="info">added</Badge> by {i.addedByName ?? '—'} ({PLACED_BY[i.addedByType] ?? i.addedByType}) · {formatDateTime(i.addedAt)}{i.additionNote ? ` · “${i.additionNote}”` : ''}
                      </div>
                    )}
                  </td>
                  <td className={`${td} text-right font-mono`}>{formatNum(i.quantity)}</td>
                  {mode === 'split' && (() => {
                    const n = Math.max(0, Math.min(i.quantity, Math.floor(Number(fulfil[i.id] ?? i.quantity) || 0)));
                    return <>
                      <td className={`${td} text-right`}>
                        <Input type="number" min={0} max={i.quantity} step={1} value={fulfil[i.id] ?? ''} aria-label={`Fulfil now for ${i.sku}`}
                          onChange={(e) => setFulfil((f) => ({ ...f, [i.id]: e.target.value }))} className="ml-auto w-20 text-right font-mono" />
                      </td>
                      <td className={`${td} text-right font-mono ${i.quantity - n ? 'font-semibold text-amber-700' : 'text-slate-400'}`}>{formatNum(i.quantity - n)}</td>
                    </>;
                  })()}
                  <td className={`${td} text-right font-mono`}>{formatINR(i.unitPrice)}</td>
                  <td className={`${td} text-right font-mono`}>{formatINR(i.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-mono">
              <tr><td className={td} colSpan={mode === 'split' ? 5 : 3}>Subtotal · {[volume?.l ? `${formatNum(volume.l)} L` : '', volume?.kg ? `${formatNum(volume.kg)} Kg` : ''].filter(Boolean).join(' · ')}</td><td className={`${td} text-right`}>{formatINR(o.subtotal)}</td></tr>
              {o.taxGst > 0 && <tr><td className={td} colSpan={mode === 'split' ? 5 : 3}>GST</td><td className={`${td} text-right`}>{formatINR(o.taxGst)}</td></tr>}
              {o.freight > 0 && <tr><td className={td} colSpan={mode === 'split' ? 5 : 3}>Freight</td><td className={`${td} text-right`}>{formatINR(o.freight)}</td></tr>}
              <tr className="font-bold text-navy"><td className={td} colSpan={mode === 'split' ? 5 : 3}>Grand total</td><td className={`${td} text-right`}>{formatINR(o.grandTotal)}</td></tr>
            </tfoot>
          </table>

          {canAdd && ['submitted', 'processing', 'backorder'].includes(o.status) && mode === 'none' && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <Button onClick={startAdd}>+ Add products to this order</Button>
              <span className="text-xs text-slate-500">Dealer asked for more, or extra stock is going with this dispatch.</span>
            </div>
          )}
          {mode === 'add' && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              {!families ? <Spinner /> : <ProductPicker families={families} priceEditable={!staff?.is_salesman} onAdd={(l) => setAddLines((ls) => [...ls, l])} />}
              <PickedLines lines={addLines} onRemove={(i) => setAddLines((ls) => ls.filter((_, j) => j !== i))} />
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Note (optional)" className="min-w-64 flex-1"><Input value={note} maxLength={300} placeholder="e.g. Dealer called — add 2 more" onChange={(e) => setNote(e.target.value)} /></Field>
                <Button variant="primary" disabled={busy || !addLines.length} onClick={submitAdd}>{busy ? 'Saving…' : 'Add to order'}</Button>
                <Button onClick={() => setMode('none')}>Back</Button>
              </div>
              <p className="text-xs text-slate-500">Recorded as added by {staff?.name} ({staff?.is_salesman ? 'Salesman' : 'HQ'}). The order total and the dealer’s bill update automatically.</p>
            </div>
          )}
          {canEdit && o.status === 'backorder' && mode === 'none' && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <Button variant="primary" disabled={busy} onClick={() => update({ status: 'submitted' }, 'Released to the factory — back in New orders')}>Stock available · release to factory</Button>
              {can('orders', 'approve') && <Button variant="ghost" className="ml-auto text-bad" onClick={() => setMode('cancel')}>Cancel back-order…</Button>}
            </div>
          )}
          {canEdit && o.status !== 'cancelled' && o.status !== 'delivered' && o.status !== 'backorder' && mode === 'none' && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {o.status === 'submitted' && <Button variant="primary" disabled={busy} onClick={() => update({ status: 'processing' }, 'Order moved to processing')}>Start processing</Button>}
              {(o.status === 'submitted' || o.status === 'processing') && <Button variant={o.status === 'processing' ? 'primary' : 'secondary'} onClick={() => setMode('dispatch')}>Dispatch…</Button>}
              {(o.status === 'submitted' || o.status === 'processing') && <Button onClick={startSplit}>Edit quantities · part fulfil…</Button>}
              {o.status === 'dispatched' && <Button onClick={() => { setDeliveryNote(''); setMode('deliver'); }}>Record delivery for dealer…</Button>}
              {can('orders', 'approve') && (o.status === 'submitted' || o.status === 'processing') && <Button variant="ghost" className="ml-auto text-bad" onClick={() => setMode('cancel')}>Cancel order…</Button>}
            </div>
          )}
          {mode === 'dispatch' && (
            <form onSubmit={submitDispatch} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="Docket / LR number" className="w-48"><Input required minLength={3} autoFocus value={docket} onChange={(e) => setDocket(e.target.value)} className="font-mono" /></Field>
              <Field label="Transporter" className="w-48"><Input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="e.g. VRL Logistics" /></Field>
              <Button type="submit" variant="primary" disabled={busy}>Confirm dispatch</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
          {mode === 'split' && (
            <form onSubmit={submitSplit} className="space-y-2 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-600">Enter what the factory can supply now. The rest moves to a linked back-order the dealer can see as <strong>Pending stock</strong>; its credit stays reserved until you release or cancel it. Set every line to 0 to park the whole order.</p>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Note for the dealer (optional)" className="min-w-64 flex-1"><Input value={note} maxLength={300} placeholder="e.g. 20 L Exterior Premium short — expected next week" onChange={(e) => setNote(e.target.value)} /></Field>
                <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save & move rest to pending'}</Button>
                <Button type="button" onClick={() => setMode('none')}>Back</Button>
              </div>
            </form>
          )}
          {mode === 'deliver' && (
            <form onSubmit={submitDeliver} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="How was delivery confirmed?" hint="Use only when the dealer cannot confirm in the app" className="min-w-64 flex-1">
                <Input required minLength={5} autoFocus value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} placeholder="e.g. Dealer confirmed on phone call, 3:40 pm" />
              </Field>
              <Button type="submit" variant="primary" disabled={busy}>Record delivery</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
          {o.events && <History events={o.events} />}
          {mode === 'cancel' && (
            <form onSubmit={submitCancel} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="Reason for cancelling" className="min-w-64 flex-1"><Input required minLength={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Button type="submit" variant="danger" disabled={busy}>Cancel order &amp; release {formatINR(o.grandTotal, true)}</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
