'use client';

import { useEffect, useMemo, useState } from 'react';
import { useDealer } from '@/components/DealerShell';
import { Badge, Button, Card, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';

interface Product { id: string; sku: string; name: string; category: string; packSize: string; unit: string; mrp: number; dealerPrice: number; colorSwatch: string }
interface Catalog { products: Product[]; creditAvailable: number }
interface Quote { subtotal: number; taxGst: number; freight: number; grandTotal: number; creditLimit: number; creditAvailable: number; withinCredit: boolean }
interface Order {
  id: string; orderNumber: string; status: string; subtotal: number; taxGst: number; freight: number; grandTotal: number; paymentTerms: string;
  deliveryAddress: string; dispatchDocket: string | null; carrier: string | null; createdAt: string; lineCount: number;
  backorderOfNumber?: string | null; revisionNote?: string | null; backorders?: { id: string; orderNumber: string; status: string }[] | null;
}
const TONE: Record<string, 'warn' | 'info' | 'ok' | 'neutral'> = { backorder: 'warn', submitted: 'warn', processing: 'info', dispatched: 'info', delivered: 'ok', cancelled: 'neutral' };

/** PRD §4.2 #5 Direct Factory Ordering: dealer-price catalogue, cart at dealer price, credit check, dockets, repeat order. */
export default function OrdersPage() {
  const { dealer } = useDealer();
  const [tab, setTab] = useState<'catalog' | 'orders'>('catalog');
  const catalog = useApi<Catalog>('/dealer/catalog');
  const orders = useApi<{ orders: Order[] }>('/dealer/orders');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [review, setReview] = useState(false);

  const byCategory = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of catalog.data?.products ?? []) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m.entries()];
  }, [catalog.data]);
  const lines = Object.entries(cart).filter(([, q]) => q > 0);
  const subtotal = lines.reduce((a, [id, q]) => a + (catalog.data?.products.find((p) => p.id === id)?.dealerPrice ?? 0) * q, 0);
  const setQty = (id: string, q: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(10_000, q)) }));

  async function repeat(o: Order) {
    try {
      const r = await api<{ order: Order }>(`/dealer/orders/${o.id}/repeat`, { method: 'POST' });
      toast(`Repeat order ${r.order.orderNumber} placed · ${inr(r.order.grandTotal)}`);
      orders.reload();
      catalog.reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <div className="space-y-3 p-4">
      <h1 className="page-title">Factory orders</h1>
      <div role="tablist" className="grid grid-cols-2 rounded-2xl bg-white p-1 shadow-card ring-1 ring-black/5">
        {(['catalog', 'orders'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-11 rounded-xl text-sm font-bold transition-colors ${tab === t ? 'bg-navy text-mango shadow' : 'text-slate-600'}`}>
            {t === 'catalog' ? 'Order' : `My orders${orders.data ? ` (${orders.data.orders.length})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'catalog' ? (
        catalog.error ? <ErrorState error={catalog.error} onRetry={catalog.reload} /> : !catalog.data ? <Spinner /> : (
          <>
            <p className="rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-slate-200 shadow-card">Credit available: <b className="font-mono">{inr(catalog.data.creditAvailable)}</b></p>
            {byCategory.map(([cat, items]) => (
              <section key={cat}>
                <h2 className="mb-2 mt-3 text-sm font-bold uppercase tracking-wide text-slate-500">{cat}</h2>
                <ul className="space-y-2">
                  {items.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200 shadow-card">
                      <span aria-hidden className="h-10 w-2 shrink-0 rounded-full" style={{ background: p.colorSwatch }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-navy">{p.name}</span>
                        <span className="block text-xs text-slate-500"><span className="font-mono">{p.sku}</span> · {p.packSize} · <b className="font-mono text-navy">{inr(p.dealerPrice)}</b> <s className="text-slate-400">{inr(p.mrp)}</s></span>
                      </span>
                      <span className="inline-flex items-center rounded-xl ring-2 ring-slate-200">
                        <button aria-label={`Less ${p.sku}`} onClick={() => setQty(p.id, (cart[p.id] ?? 0) - 1)} className="grid h-11 w-10 place-items-center text-xl font-bold text-navy">−</button>
                        <input aria-label={`Quantity ${p.sku}`} inputMode="numeric" value={cart[p.id] ?? 0} onChange={(e) => setQty(p.id, Number(e.target.value.replace(/\D/g, '')) || 0)}
                          className="w-10 bg-transparent text-center font-mono font-bold outline-none" />
                        <button aria-label={`More ${p.sku}`} onClick={() => setQty(p.id, (cart[p.id] ?? 0) + 1)} className="grid h-11 w-10 place-items-center text-xl font-bold text-navy">+</button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {lines.length > 0 && (
              <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-lg px-4">
                <Button block className="shadow-xl" disabled={dealer?.status === 'hold'} onClick={() => setReview(true)}>
                  Review order · {lines.reduce((a, [, q]) => a + q, 0)} packs · {inr(subtotal)}
                </Button>
              </div>
            )}
          </>
        )
      ) : orders.error ? <ErrorState error={orders.error} onRetry={orders.reload} /> : !orders.data ? <Spinner /> : orders.data.orders.length === 0 ? (
        <p className="py-10 text-center text-slate-500">No factory orders yet.</p>
      ) : (
        <ul className="space-y-2">
          {orders.data.orders.map((o) => (
            <li key={o.id}>
              <Card className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div><div className="font-mono font-bold text-navy">{o.orderNumber}</div><div className="text-xs text-slate-500">{dateTime(o.createdAt)} · {o.lineCount} line{o.lineCount === 1 ? '' : 's'}</div></div>
                  <Badge tone={TONE[o.status] ?? 'neutral'}>{o.status === 'backorder' ? 'pending stock' : o.status}</Badge>
                </div>
                {o.status === 'backorder' && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Pending stock{o.backorderOfNumber ? ` from ${o.backorderOfNumber}` : ''} — Orion will dispatch it as soon as stock is available.{o.revisionNote ? ` Note: ${o.revisionNote}` : ''}
                  </p>
                )}
                {o.backorders?.length ? <p className="mt-2 text-xs text-slate-500">Part supplied · rest pending as {o.backorders.map((b) => b.orderNumber).join(', ')}</p> : null}
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div className="text-sm">{o.dispatchDocket ? <>Docket / LR <b className="font-mono">{o.dispatchDocket}</b>{o.carrier && ` · ${o.carrier}`}</> : <span className="text-slate-500">Awaiting dispatch</span>}</div>
                  <div className="font-mono text-lg font-bold text-navy">{inr(o.grandTotal)}</div>
                </div>
                {o.status !== 'cancelled' && o.status !== 'backorder' && <Button variant="outline" className="mt-3 min-h-10 text-sm" disabled={dealer?.status === 'hold'} onClick={() => repeat(o)}>↻ Repeat order</Button>}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {catalog.data && (
        <ReviewSheet open={review} onClose={() => setReview(false)} lines={lines} catalog={catalog.data}
          onPlaced={(o) => { setReview(false); setCart({}); toast(`Order ${o.orderNumber} placed · ${inr(o.grandTotal)}`); orders.reload(); catalog.reload(); setTab('orders'); }} />
      )}
    </div>
  );
}

function ReviewSheet({ open, onClose, lines, catalog, onPlaced }: {
  open: boolean; onClose: () => void; lines: [string, number][]; catalog: Catalog; onPlaced: (o: Order) => void;
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const items = lines.map(([productId, quantity]) => ({ productId, quantity }));
  const key = JSON.stringify(items);

  useEffect(() => {
    if (!open) return;
    api<Quote>('/dealer/orders/quote', { method: 'POST', body: { items: JSON.parse(key) } })
      .then((q) => { setQuote(q); setError(''); }).catch((e) => setError(e.message));
  }, [open, key]);
  useEffect(() => {
    if (!open || address) return;
    // Default to the address of the last order.
    api<{ orders: Order[] }>('/dealer/orders').then((r) => { if (r.orders[0]) setAddress(r.orders[0].deliveryAddress); }).catch(() => undefined);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function place() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: Order }>('/dealer/orders', { method: 'POST', body: { items, deliveryAddress: address } });
      onPlaced(r.order);
    } catch (e) {
      const ae = e as ApiError;
      setError(ae.code === 'validation_error' ? 'Enter the full delivery address (at least 10 characters).' : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Review factory order"
      footer={<Button block disabled={busy || !quote?.withinCredit || address.trim().length < 10} onClick={place}>{busy ? 'Placing…' : `Place order · ${quote ? inr(quote.grandTotal) : ''}`}</Button>}>
      <div className="space-y-4">
        <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
          {lines.map(([id, q]) => {
            const p = catalog.products.find((x) => x.id === id)!;
            return <li key={id} className="flex justify-between gap-3 px-4 py-2.5 text-sm"><span>{q} × {p.name} {p.packSize}</span><span className="font-mono">{inr(q * p.dealerPrice)}</span></li>;
          })}
        </ul>
        {!quote ? <Spinner /> : (
          <dl className="space-y-1 rounded-2xl bg-slate-50 p-4 font-mono text-sm">
            <div className="flex justify-between text-base font-bold text-navy"><dt className="font-sans">Order total</dt><dd>{inr(quote.grandTotal)}</dd></div>
            <div className={`flex justify-between pt-1 ${quote.withinCredit ? 'text-emerald-700' : 'text-bad'}`}>
              <dt className="font-sans font-semibold">{quote.withinCredit ? 'Credit available' : 'Over credit available'}</dt><dd>{inr(quote.creditAvailable)}</dd>
            </div>
          </dl>
        )}
        {quote && !quote.withinCredit && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">This order is {inr(quote.grandTotal - quote.creditAvailable)} over your available credit. Reduce quantities or clear outstanding dues with Orion.</p>}
        <Field label="Delivery address"><Input required minLength={10} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Shop / godown address with PIN" /></Field>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
        <p className="text-xs text-slate-500">{num(lines.reduce((a, [, q]) => a + q, 0))} packs. Prices are dealer prices at the time of ordering.</p>
      </div>
    </Sheet>
  );
}
