'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useDealer } from '@/components/DealerShell';
import { Badge, Button, Card, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';

interface Variant { id: string; sku: string; base: string | null; packSize: string; unit: string; mrp: number; dealerPrice: number }
interface Family { id: string; code: string; name: string; category: string; baseApplicable: boolean; bases: string[]; colorSwatch: string; description: string | null; variants: Variant[] }
interface Catalog { families: Family[]; creditAvailable: number }
interface Quote { subtotal: number; taxGst: number; freight: number; grandTotal: number; creditLimit: number; creditAvailable: number; withinCredit: boolean }
interface OrderItem {
  id: string; sku: string; name: string; base: string | null; packSize: string; quantity: number; unitPrice: number; lineTotal: number;
  isAddition: boolean; addedByType: 'dealer' | 'salesman' | 'admin'; addedByName: string | null; addedAt: string; additionNote: string | null;
}
interface Order {
  id: string; orderNumber: string; status: string; subtotal: number; taxGst: number; freight: number; grandTotal: number; paymentTerms: string;
  deliveryAddress: string; dispatchDocket: string | null; carrier: string | null; createdAt: string; dispatchedAt: string | null; lineCount: number;
  backorderOfNumber?: string | null; revisionNote?: string | null; backorders?: { id: string; orderNumber: string; status: string }[] | null;
  placedByType: 'dealer' | 'salesman' | 'admin'; placedByName: string | null; additionCount: number;
  deliveryConfirmedAt: string | null; deliveryConfirmedVia: 'otp' | 'signature' | 'hq' | null; deliveryReceiverName: string | null;
  items?: OrderItem[];
}
type Cart = Record<string, number>;

const TONE: Record<string, 'warn' | 'info' | 'ok' | 'neutral'> = { backorder: 'warn', submitted: 'warn', processing: 'info', dispatched: 'info', delivered: 'ok', cancelled: 'neutral' };
const STATUS: Record<string, string> = { backorder: 'pending stock', submitted: 'placed', processing: 'processing', dispatched: 'dispatched', delivered: 'received', cancelled: 'cancelled' };
const WHO: Record<string, string> = { dealer: 'you', salesman: 'salesman', admin: 'Orion HQ' };
const nice = (pack: string) => pack.replace(/ L$/, ' LTR').replace(/ Kg$/, ' KG');
const OPEN_FOR_ADD = ['submitted', 'processing', 'backorder'];

/** Direct factory ordering: Product → Base (if any) → Pack size → Add to order. Add more to an open order; confirm receipt. */
export default function OrdersPage() {
  const { dealer } = useDealer();
  const [tab, setTab] = useState<'catalog' | 'orders'>('catalog');
  const catalog = useApi<Catalog>('/dealer/catalog');
  const orders = useApi<{ orders: Order[] }>('/dealer/orders');
  const [cart, setCart] = useState<Cart>({});
  const [review, setReview] = useState(false);
  const [addTo, setAddTo] = useState<Order | null>(null);
  const [detail, setDetail] = useState<Order | null>(null);
  const [confirming, setConfirming] = useState<Order | null>(null);

  const variants = useMemo(() => {
    const m = new Map<string, { v: Variant; f: Family }>();
    for (const f of catalog.data?.families ?? []) for (const v of f.variants) m.set(v.id, { v, f });
    return m;
  }, [catalog.data]);
  const lines = Object.entries(cart).filter(([id, q]) => q > 0 && variants.has(id));
  const subtotal = lines.reduce((a, [id, q]) => a + (variants.get(id)?.v.dealerPrice ?? 0) * q, 0);
  const packs = lines.reduce((a, [, q]) => a + q, 0);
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
  function startAdd(o: Order) {
    setDetail(null);
    setCart({});
    setAddTo(o);
    setTab('catalog');
  }
  const done = () => { setReview(false); setCart({}); setAddTo(null); orders.reload(); catalog.reload(); setTab('orders'); };

  return (
    <div className="space-y-3 p-4">
      <h1 className="page-title">Factory orders</h1>
      <div role="tablist" className="grid grid-cols-2 rounded-2xl bg-white p-1 shadow-card ring-1 ring-black/5">
        {(['catalog', 'orders'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-11 rounded-xl text-sm font-bold transition-colors ${tab === t ? 'bg-navy text-mango shadow' : 'text-slate-600'}`}>
            {t === 'catalog' ? (addTo ? 'Add products' : 'Order') : `My orders${orders.data ? ` (${orders.data.orders.length})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'catalog' ? (
        catalog.error ? <ErrorState error={catalog.error} onRetry={catalog.reload} /> : !catalog.data ? <Spinner /> : (
          <>
            {addTo ? (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">
                <span>Adding products to <b className="font-mono">{addTo.orderNumber}</b></span>
                <button onClick={() => { setAddTo(null); setCart({}); }} className="min-h-10 rounded-lg px-2 font-bold underline">Cancel</button>
              </div>
            ) : (
              <p className="rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-slate-200 shadow-card">Credit available: <b className="font-mono">{inr(catalog.data.creditAvailable)}</b></p>
            )}
            <OrderBuilder families={catalog.data.families} cart={cart}
              onAdd={(id, q) => { setQty(id, (cart[id] ?? 0) + q); const x = variants.get(id)!; toast(`Added ${q} × ${x.f.name}${x.v.base ? ` ${x.v.base}` : ''} ${nice(x.v.packSize)}`); }} />
            {lines.length > 0 && (
              <section aria-label="Items in this order">
                <h2 className="mb-2 mt-1 text-sm font-bold uppercase tracking-wide text-slate-500">{addTo ? 'Adding to the order' : 'In this order'} ({lines.length})</h2>
                <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-card ring-1 ring-slate-200">
                  {lines.map(([id, q]) => {
                    const x = variants.get(id)!;
                    return (
                      <li key={id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold leading-snug text-navy">{x.f.name}</span>
                          <span className="block text-xs text-slate-500">{x.v.base ? `${x.v.base} · ` : ''}{nice(x.v.packSize)} · {inr(x.v.dealerPrice)}</span>
                        </span>
                        <Stepper value={q} min={0} onChange={(n) => setQty(id, n)} small />
                        <span className="w-20 text-right font-mono text-xs font-bold">{inr(q * x.v.dealerPrice)}</span>
                      </li>
                    );
                  })}
                </ul>
                <div className="h-16" aria-hidden />
              </section>
            )}
            {lines.length > 0 && (
              <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-lg px-4">
                <Button block className="shadow-xl" disabled={dealer?.status === 'hold'} onClick={() => setReview(true)}>
                  {addTo ? `Review additions` : 'Review order'} · {packs} pack{packs === 1 ? '' : 's'} · {inr(subtotal)}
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
                <button className="block w-full text-left" onClick={() => setDetail(o)}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono font-bold text-navy">{o.orderNumber}</div>
                      <div className="text-xs text-slate-500">{dateTime(o.createdAt)} · {o.lineCount} line{o.lineCount === 1 ? '' : 's'}{o.additionCount ? ` · ${o.additionCount} added later` : ''}</div>
                      {o.placedByType !== 'dealer' && <div className="text-xs font-semibold text-sky-700">Placed by {WHO[o.placedByType]} {o.placedByName}</div>}
                    </div>
                    <Badge tone={TONE[o.status] ?? 'neutral'}>{STATUS[o.status] ?? o.status}</Badge>
                  </div>
                </button>
                {o.status === 'backorder' && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Pending stock{o.backorderOfNumber ? ` from ${o.backorderOfNumber}` : ''} — Orion will dispatch it as soon as stock is available.{o.revisionNote ? ` Note: ${o.revisionNote}` : ''}
                  </p>
                )}
                {o.backorders?.length ? <p className="mt-2 text-xs text-slate-500">Part supplied · rest pending as {o.backorders.map((b) => b.orderNumber).join(', ')}</p> : null}
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div className="text-sm">
                    {o.dispatchDocket ? <>Docket / LR <b className="font-mono">{o.dispatchDocket}</b>{o.carrier && ` · ${o.carrier}`}</> : <span className="text-slate-500">Awaiting dispatch</span>}
                    {o.status === 'delivered' && o.deliveryConfirmedAt && <span className="block text-xs text-emerald-700">Received {dateTime(o.deliveryConfirmedAt)}{o.deliveryReceiverName ? ` · ${o.deliveryReceiverName}` : ''}</span>}
                  </div>
                  <div className="font-mono text-lg font-bold text-navy">{inr(o.grandTotal)}</div>
                </div>
                {o.status === 'dispatched' && (
                  <Button block className="mt-3" onClick={() => setConfirming(o)}>✓ Order received — confirm delivery</Button>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {OPEN_FOR_ADD.includes(o.status) && <Button variant="outline" className="min-h-10 text-sm" disabled={dealer?.status === 'hold'} onClick={() => startAdd(o)}>+ Add products</Button>}
                  {o.status !== 'cancelled' && o.status !== 'backorder' && <Button variant="outline" className="min-h-10 text-sm" disabled={dealer?.status === 'hold'} onClick={() => repeat(o)}>↻ Repeat order</Button>}
                  <Button variant="ghost" className="min-h-10 text-sm" onClick={() => setDetail(o)}>Details</Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {catalog.data && (
        <ReviewSheet open={review} onClose={() => setReview(false)} lines={lines} variants={variants} addTo={addTo}
          onQty={setQty} onPlaced={(o, added) => { toast(added ? `Added to ${o.orderNumber} · new total ${inr(o.grandTotal)}` : `Order ${o.orderNumber} placed · ${inr(o.grandTotal)}`); done(); }} />
      )}
      {detail && <OrderSheet orderId={detail.id} onClose={() => setDetail(null)} onAdd={startAdd} onConfirm={(o) => { setDetail(null); setConfirming(o); }} />}
      {confirming && <ConfirmDelivery order={confirming} onClose={() => setConfirming(null)} onDone={() => { setConfirming(null); orders.reload(); toast('Thank you — delivery confirmed'); }} />}
    </div>
  );
}

/** Quantity stepper: − value +. */
function Stepper({ value, onChange, min = 1, small }: { value: number; onChange: (n: number) => void; min?: number; small?: boolean }) {
  const h = small ? 'h-9 w-9 text-lg' : 'h-12 w-12 text-2xl';
  return (
    <span className="inline-flex shrink-0 items-center rounded-xl bg-white ring-2 ring-slate-200">
      <button type="button" aria-label="Less" onClick={() => onChange(Math.max(min, value - 1))} className={`grid place-items-center font-bold text-navy ${h}`}>−</button>
      <input aria-label="Quantity" inputMode="numeric" value={value}
        onChange={(e) => onChange(Math.max(min, Math.min(10_000, Number(e.target.value.replace(/\D/g, '')) || min)))}
        className={`${small ? 'w-8 text-sm' : 'w-12 text-lg'} bg-transparent text-center font-mono font-bold outline-none`} />
      <button type="button" aria-label="More" onClick={() => onChange(Math.min(10_000, value + 1))} className={`grid place-items-center font-bold text-navy ${h}`}>+</button>
    </span>
  );
}

const selectCls = 'h-12 w-full min-w-0 appearance-none rounded-xl border-2 border-slate-200 bg-white bg-[length:12px] bg-[right_0.75rem_center] bg-no-repeat pl-3 pr-8 text-sm font-semibold text-navy focus:border-amber-brand focus:outline-none disabled:bg-slate-50 disabled:text-slate-400';
const chevron = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%230B0B0F' stroke-width='2'/%3E%3C/svg%3E\")" };

/** Order entry as three dropdowns — Product ▼ · Base ▼ · Pack size ▼ — then − qty + and Add. The base dropdown
 * only lists bases for products that have them; pack sizes are only those offered for the chosen base. */
function OrderBuilder({ families, cart, onAdd }: { families: Family[]; cart: Cart; onAdd: (variantId: string, qty: number) => void }) {
  const [familyId, setFamilyId] = useState('');
  const [base, setBase] = useState('');
  const [variantId, setVariantId] = useState('');
  const [qty, setQty] = useState(1);
  const family = families.find((f) => f.id === familyId);
  const packs = family ? family.variants.filter((v) => !family.baseApplicable || v.base === base) : [];
  const v = packs.find((x) => x.id === variantId);
  const categories = [...new Set(families.map((f) => f.category))];

  function pickFamily(id: string) {
    const f = families.find((x) => x.id === id);
    setFamilyId(id);
    const b = f?.baseApplicable && f.bases.length === 1 ? f.bases[0] : '';
    setBase(b);
    const list = f ? f.variants.filter((x) => !f.baseApplicable || x.base === b) : [];
    setVariantId(list.length === 1 && (!f?.baseApplicable || b) ? list[0].id : '');
    setQty(1);
  }
  function pickBase(b: string) {
    setBase(b);
    const list = family?.variants.filter((x) => x.base === b) ?? [];
    setVariantId(list.length === 1 ? list[0].id : '');
  }

  return (
    <section aria-label="Add a product" className="space-y-2.5 rounded-2xl bg-white p-3 shadow-card ring-1 ring-slate-200">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr]">
        <label className="col-span-2 sm:col-span-1">
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Product</span>
          <select value={familyId} onChange={(e) => pickFamily(e.target.value)} className={selectCls} style={chevron}>
            <option value="">Select product</option>
            {categories.map((c) => (
              <optgroup key={c} label={c}>
                {families.filter((f) => f.category === c).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Base</span>
          <select value={base} onChange={(e) => pickBase(e.target.value)} disabled={!family?.baseApplicable} className={selectCls} style={chevron}>
            <option value="">{!family ? 'Base' : family.baseApplicable ? 'Select base' : 'No base'}</option>
            {family?.baseApplicable && family.bases.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500">Pack size</span>
          <select value={variantId} onChange={(e) => setVariantId(e.target.value)} disabled={!family || (family.baseApplicable && !base)} className={selectCls} style={chevron}>
            <option value="">Pack size</option>
            {packs.map((p) => <option key={p.id} value={p.id}>{nice(p.packSize)} · {inr(p.dealerPrice)}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2">
        <Stepper value={qty} onChange={setQty} />
        <Button className="min-h-12 flex-1" disabled={!v} onClick={() => { onAdd(v!.id, qty); setVariantId(packs.length === 1 ? v!.id : ''); setQty(1); }}>
          {v ? `Add · ${inr(v.dealerPrice * qty)}` : 'Add to order'}
        </Button>
      </div>
      {v && <p className="text-xs text-slate-500">MRP {inr(v.mrp)} · dealer price {inr(v.dealerPrice)} per pack{cart[v.id] ? ` · ${cart[v.id]} already in this order` : ''}</p>}
    </section>
  );
}

function ReviewSheet({ open, onClose, lines, variants, addTo, onQty, onPlaced }: {
  open: boolean; onClose: () => void; lines: [string, number][]; variants: Map<string, { v: Variant; f: Family }>; addTo: Order | null;
  onQty: (id: string, q: number) => void; onPlaced: (o: Order, added: boolean) => void;
}) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const items = lines.map(([productId, quantity]) => ({ productId, quantity }));
  const packCount = lines.reduce((a, [, q]) => a + q, 0);
  const key = JSON.stringify(items);

  useEffect(() => {
    if (!open || !items.length) return;
    api<Quote>('/dealer/orders/quote', { method: 'POST', body: { items: JSON.parse(key) } })
      .then((q) => { setQuote(q); setError(''); }).catch((e) => setError(e.message));
  }, [open, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || address || addTo) return;
    // Default to the address of the last order.
    api<{ orders: Order[] }>('/dealer/orders').then((r) => { if (r.orders[0]) setAddress(r.orders[0].deliveryAddress); }).catch(() => undefined);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function place() {
    setBusy(true);
    setError('');
    try {
      const r = addTo
        ? await api<{ order: Order }>(`/dealer/orders/${addTo.id}/items`, { method: 'POST', body: { items, note: note.trim() || undefined } })
        : await api<{ order: Order }>('/dealer/orders', { method: 'POST', body: { items, deliveryAddress: address } });
      onPlaced(r.order, Boolean(addTo));
    } catch (e) {
      const ae = e as ApiError;
      setError(ae.code === 'validation_error' && !addTo ? 'Enter the full delivery address (at least 10 characters).' : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={addTo ? `Add to ${addTo.orderNumber}` : 'Review factory order'}
      footer={<Button block disabled={busy || !items.length || !quote?.withinCredit || (!addTo && address.trim().length < 10)} onClick={place}>
        {busy ? 'Saving…' : addTo ? `Add to order · ${quote ? inr(quote.grandTotal) : ''}` : `Place order · ${quote ? inr(quote.grandTotal) : ''}`}
      </Button>}>
      <div className="space-y-4">
        <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
          {lines.map(([id, q]) => {
            const x = variants.get(id)!;
            return (
              <li key={id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-semibold text-navy">{x.f.name}</span>
                  <span className="block text-xs text-slate-500">{x.v.base ? `${x.v.base} · ` : ''}{nice(x.v.packSize)} · {inr(x.v.dealerPrice)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-xl ring-1 ring-slate-200">
                    <button aria-label="Less" onClick={() => onQty(id, q - 1)} className="grid h-9 w-8 place-items-center font-bold">−</button>
                    <span className="w-8 text-center font-mono font-bold">{q}</span>
                    <button aria-label="More" onClick={() => onQty(id, q + 1)} className="grid h-9 w-8 place-items-center font-bold">+</button>
                  </span>
                  <span className="w-20 text-right font-mono">{inr(q * x.v.dealerPrice)}</span>
                </span>
              </li>
            );
          })}
        </ul>
        {!items.length ? <p className="text-center text-sm text-slate-500">Nothing in the order.</p> : !quote ? <Spinner /> : (
          <dl className="space-y-1 rounded-2xl bg-slate-50 p-4 font-mono text-sm">
            <div className="flex justify-between text-base font-bold text-navy"><dt className="font-sans">{addTo ? 'Added value' : 'Order total'}</dt><dd>{inr(quote.grandTotal)}</dd></div>
            <div className={`flex justify-between pt-1 ${quote.withinCredit ? 'text-emerald-700' : 'text-bad'}`}>
              <dt className="font-sans font-semibold">{quote.withinCredit ? 'Credit available' : 'Over credit available'}</dt><dd>{inr(quote.creditAvailable)}</dd>
            </div>
          </dl>
        )}
        {quote && !quote.withinCredit && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">This is {inr(quote.grandTotal - quote.creditAvailable)} over your available credit. Reduce quantities or clear outstanding dues with Orion.</p>}
        {addTo
          ? <Field label="Note for Orion (optional)"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Please send with the same dispatch" /></Field>
          : <Field label="Delivery address"><Input required minLength={10} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Shop / godown address with PIN" /></Field>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
        <p className="text-xs text-slate-500">{num(packCount)} pack{packCount === 1 ? '' : 's'}. Prices are dealer prices at the time of ordering.</p>
      </div>
    </Sheet>
  );
}

function OrderSheet({ orderId, onClose, onAdd, onConfirm }: { orderId: string; onClose: () => void; onAdd: (o: Order) => void; onConfirm: (o: Order) => void }) {
  const { data, error } = useApi<{ order: Order }>(`/dealer/orders/${orderId}`);
  const o = data?.order;
  const original = o?.items?.filter((i) => !i.isAddition) ?? [];
  const added = o?.items?.filter((i) => i.isAddition) ?? [];
  const Line = ({ i }: { i: OrderItem }) => (
    <li className="flex justify-between gap-3 px-4 py-2.5 text-sm">
      <span className="min-w-0">
        <span className="block">{i.quantity} × {i.name}</span>
        <span className="block text-xs text-slate-500">{i.base ? `${i.base} · ` : ''}{nice(i.packSize)} · {inr(i.unitPrice)}</span>
        {i.isAddition && <span className="block text-xs text-sky-700">Added by {i.addedByType === 'dealer' ? 'you' : `${WHO[i.addedByType]} ${i.addedByName ?? ''}`} · {dateTime(i.addedAt)}</span>}
      </span>
      <span className="font-mono">{inr(i.lineTotal)}</span>
    </li>
  );
  return (
    <Sheet open onClose={onClose} title={o ? o.orderNumber : 'Order'}
      footer={o && (o.status === 'dispatched'
        ? <Button block onClick={() => onConfirm(o)}>✓ Order received — confirm delivery</Button>
        : OPEN_FOR_ADD.includes(o.status) ? <Button block variant="outline" onClick={() => onAdd(o)}>+ Add products to this order</Button> : undefined)}>
      {error ? <ErrorState error={error} /> : !o ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-600">{dateTime(o.createdAt)}<br />Placed by {o.placedByType === 'dealer' ? 'you' : `${WHO[o.placedByType]} ${o.placedByName ?? ''}`}</span>
            <Badge tone={TONE[o.status] ?? 'neutral'}>{STATUS[o.status] ?? o.status}</Badge>
          </div>
          <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">{original.map((i) => <Line key={i.id} i={i} />)}</ul>
          {added.length > 0 && (
            <>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Added later</h3>
              <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-sky-200">{added.map((i) => <Line key={i.id} i={i} />)}</ul>
            </>
          )}
          <div className="flex justify-between rounded-2xl bg-slate-50 p-4 font-bold text-navy"><span>Order total</span><span className="font-mono">{inr(o.grandTotal)}</span></div>
          {o.dispatchDocket && <p className="text-sm">Dispatched {o.dispatchedAt ? dateTime(o.dispatchedAt) : ''} · LR <b className="font-mono">{o.dispatchDocket}</b>{o.carrier ? ` · ${o.carrier}` : ''}</p>}
          {o.status === 'delivered' && o.deliveryConfirmedAt && (
            <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
              Received {dateTime(o.deliveryConfirmedAt)}{o.deliveryReceiverName ? ` by ${o.deliveryReceiverName}` : ''} · confirmed {o.deliveryConfirmedVia === 'otp' ? 'with OTP' : o.deliveryConfirmedVia === 'signature' ? 'with signature' : 'by Orion HQ'}
            </p>
          )}
          <p className="text-xs text-slate-500">Deliver to: {o.deliveryAddress}</p>
        </div>
      )}
    </Sheet>
  );
}

/** Goods received: who received them, then an OTP on the registered mobile or a signature on the screen. */
function ConfirmDelivery({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState<'otp' | 'signature'>('otp');
  const [receiver, setReceiver] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState<{ sentTo: string; devOtp?: string } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pad = useRef<SignaturePadHandle>(null);
  const [signed, setSigned] = useState(false);

  async function sendOtp() {
    setBusy(true);
    setError('');
    try {
      setSent(await api<{ sentTo: string; devOtp?: string }>(`/dealer/orders/${order.id}/delivery-otp`, { method: 'POST' }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await api(`/dealer/orders/${order.id}/confirm-delivery`, { method: 'POST', body: {
        method, receiverName: receiver.trim(), note: note.trim() || undefined,
        ...(method === 'otp' ? { otp } : { signature: pad.current?.toDataUrl() }),
      } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const ready = receiver.trim().length >= 2 && (method === 'otp' ? /^\d{6}$/.test(otp) : signed);

  return (
    <Sheet open onClose={onClose} title={`Confirm receipt · ${order.orderNumber}`}
      footer={<Button block disabled={busy || !ready} onClick={confirm}>{busy ? 'Confirming…' : '✓ Confirm order received'}</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Confirm only after the goods (LR <b className="font-mono">{order.dispatchDocket}</b>) have reached your shop. The date, time and your login are recorded.</p>
        <Field label="Received by"><Input value={receiver} maxLength={120} onChange={(e) => setReceiver(e.target.value)} placeholder="Name of the person who received the goods" /></Field>
        <div role="radiogroup" aria-label="How to confirm" className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1">
          {(['otp', 'signature'] as const).map((m) => (
            <button key={m} role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={`min-h-11 rounded-xl text-sm font-bold ${method === m ? 'bg-navy text-mango shadow' : 'text-slate-600'}`}>
              {m === 'otp' ? 'OTP on mobile' : 'Digital signature'}
            </button>
          ))}
        </div>
        {method === 'otp' ? (
          <div className="space-y-2">
            <Button variant="outline" block disabled={busy} onClick={sendOtp}>{sent ? 'Resend OTP' : 'Send OTP to my registered mobile'}</Button>
            {sent && <p className="text-xs text-slate-500">OTP sent to {sent.sentTo}.{sent.devOtp ? ` Test OTP: ${sent.devOtp}` : ''}</p>}
            {sent && <Field label="Enter OTP"><Input inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} className="text-center font-mono text-2xl tracking-[0.4em]" /></Field>}
          </div>
        ) : (
          <div>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-sm font-bold text-navy">Sign below</span><button onClick={() => { pad.current?.clear(); setSigned(false); }} className="min-h-10 px-2 text-sm font-semibold text-orange-ink">Clear</button></div>
            <SignaturePad ref={pad} onSigned={() => setSigned(true)} />
          </div>
        )}
        <Field label="Note (optional)"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 2 buckets dented" /></Field>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
      </div>
    </Sheet>
  );
}

interface SignaturePadHandle { toDataUrl: () => string; clear: () => void }

/** Finger / mouse signature on a canvas, exported as a small PNG. */
function SignaturePad({ ref, onSigned }: { ref: React.Ref<SignaturePadHandle>; onSigned: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0B0B0F';
  }, []);

  const handle = useMemo<SignaturePadHandle>(() => ({
    toDataUrl: () => canvas.current!.toDataURL('image/png'),
    clear: () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); },
  }), []);
  useEffect(() => {
    if (typeof ref === 'function') ref(handle);
    else if (ref) (ref as React.RefObject<SignaturePadHandle | null>).current = handle;
  }, [ref, handle]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <canvas ref={canvas} aria-label="Signature pad" className="h-40 w-full touch-none rounded-2xl bg-white ring-2 ring-slate-200"
      onPointerDown={(e) => {
        drawing.current = true;
        canvas.current!.setPointerCapture(e.pointerId);
        const ctx = canvas.current!.getContext('2d')!;
        const [x, y] = point(e);
        ctx.beginPath();
        ctx.moveTo(x, y);
      }}
      onPointerMove={(e) => {
        if (!drawing.current) return;
        const ctx = canvas.current!.getContext('2d')!;
        const [x, y] = point(e);
        ctx.lineTo(x, y);
        ctx.stroke();
        onSigned();
      }}
      onPointerUp={() => { drawing.current = false; }}
      onPointerLeave={() => { drawing.current = false; }} />
  );
}
