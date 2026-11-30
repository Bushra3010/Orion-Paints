'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { usePainter } from '@/components/painter';
import { Badge, Button, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, imageSrc, useApi } from '@/lib/api';
import { num } from '@/lib/format';
import { useLang, useT, useTx } from '@/lib/i18n';
import { CATEGORY_ICON, type StoreItem } from '@/lib/types';

const CART_KEY = 'orion_cart';
type Cart = Record<string, number>;

function loadCart(): Cart {
  try {
    const c = JSON.parse(localStorage.getItem(CART_KEY) ?? '{}');
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

function ItemImage({ item, className }: { item: StoreItem; className: string }) {
  const src = imageSrc(item.imageUrl);
  return (
    <div className={`grid place-items-center overflow-hidden bg-slate-100 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span aria-hidden className="text-5xl">{CATEGORY_ICON[item.category] ?? '🎁'}</span>}
    </div>
  );
}

export default function StorePage() {
  const t = useT();
  const tr = useTx();
  const { lang } = useLang();
  const { me, reload: reloadMe } = usePainter();
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const { data, error, reload } = useApi<{ products: StoreItem[]; categories: string[] }>(
    `/life-store/products?${new URLSearchParams({ ...(category ? { category } : {}), ...(q ? { search: q } : {}) })}`,
  );
  const [cart, setCart] = useState<Cart>({});
  const [catalog, setCatalog] = useState<Record<string, StoreItem>>({});
  const [detail, setDetail] = useState<StoreItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the saved cart is only readable after mount
    setCart(loadCart());
  }, []);
  useEffect(() => {
    const id = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);
  // Remember every item seen so the cart can show items from other categories/searches.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data) setCatalog((c) => ({ ...c, ...Object.fromEntries(data.products.map((p) => [p.id, p])) }));
  }, [data]);

  function update(next: Cart) {
    setCart(next);
    try { localStorage.setItem(CART_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  const setQty = (id: string, qty: number) => {
    const next = { ...cart };
    if (qty <= 0) delete next[id];
    else next[id] = Math.min(qty, catalog[id]?.stock ?? qty, 20);
    update(next);
  };

  const lines = Object.entries(cart).filter(([id]) => catalog[id]).map(([id, qty]) => ({ item: catalog[id], qty }));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const total = lines.reduce((a, l) => a + l.qty * l.item.pointsPrice, 0);

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-extrabold text-navy">{t('store.title')}</h1>
        <Link href="/store/orders" className="min-h-10 rounded-full bg-white px-3 py-2 text-sm font-semibold text-navy ring-1 ring-slate-200">{t('store.myOrders')}</Link>
      </div>
      <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('store.search')} aria-label={t('store.search')} />
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {['', ...(data?.categories ?? [])].map((c) => (
          <button key={c || 'all'} onClick={() => setCategory(c)} aria-pressed={category === c}
            className={`min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${category === c ? 'bg-navy text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>
            {c ? `${CATEGORY_ICON[c] ?? ''} ${tr(`cat.${c}`, c)}` : t('store.all')}
          </button>
        ))}
      </div>

      {error ? <ErrorState error={error} onRetry={reload} /> : !data ? <Spinner /> : data.products.length === 0 ? (
        <p className="py-12 text-center text-slate-500">{t('store.empty')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3">
          {data.products.map((p) => (
            <li key={p.id}>
              <button onClick={() => setDetail(p)} className="flex h-full w-full flex-col overflow-hidden rounded-2xl bg-white text-left ring-1 ring-slate-200 active:ring-amber-brand">
                <div className="relative">
                  <ItemImage item={p} className="aspect-square w-full" />
                  {p.tag && <span className="absolute left-2 top-2"><Badge tone="info">{p.tag}</Badge></span>}
                  {!p.inStock && <span className="absolute inset-0 grid place-items-center bg-white/70 font-bold text-slate-600">{t('store.outOfStock')}</span>}
                </div>
                <div className="flex flex-1 flex-col p-3">
                  <div className="line-clamp-2 text-sm font-semibold text-navy">{p.name}</div>
                  {p.rating != null && <div className="mt-0.5 text-xs text-amber-600">★ {p.rating}</div>}
                  <div className="mt-auto pt-2 font-mono font-extrabold text-amber-brand">{num(p.pointsPrice, lang)} <span className="text-xs">{t('common.pts')}</span></div>
                  {p.inStock && p.stock <= 5 && <div className="text-[11px] font-semibold text-bad">{t('store.onlyLeft', { n: p.stock })}</div>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-lg px-4">
          <Button block onClick={() => setCartOpen(true)} className="shadow-xl">🛒 {t('store.viewCart', { n: count, pts: num(total, lang) })}</Button>
        </div>
      )}

      <Sheet open={Boolean(detail)} onClose={() => setDetail(null)} title={detail?.name ?? ''}
        footer={detail && (detail.inStock ? (
          cart[detail.id] ? (
            <div className="flex items-center gap-3">
              <Stepper qty={cart[detail.id]} max={Math.min(detail.stock, 20)} onChange={(n) => setQty(detail.id, n)} />
              <Button className="flex-1" onClick={() => { setDetail(null); setCartOpen(true); }}>{t('store.cart')} →</Button>
            </div>
          ) : (
            <Button block onClick={() => setQty(detail.id, 1)}>{t('store.addToCart')} · {num(detail.pointsPrice, lang)} {t('common.pts')}</Button>
          )
        ) : <Button block disabled>{t('store.outOfStock')}</Button>)}>
        {detail && (
          <div className="space-y-3">
            <ItemImage item={detail} className="aspect-[4/3] w-full rounded-2xl" />
            <div className="flex items-center justify-between">
              <span className="font-mono text-2xl font-extrabold text-amber-brand">{num(detail.pointsPrice, lang)} {t('common.pts')}</span>
              {detail.rating != null && <span className="text-sm font-semibold text-amber-600">★ {detail.rating}</span>}
            </div>
            <div className="text-xs font-semibold text-slate-500">{tr(`cat.${detail.category}`, detail.category)}</div>
            {detail.description && <p className="text-slate-700">{detail.description}</p>}
            {detail.specifications?.length > 0 && (
              <div>
                <h3 className="mb-1 font-bold text-navy">{t('store.specs')}</h3>
                <dl className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                  {detail.specifications.map((s) => (
                    <div key={s.label} className="flex justify-between gap-3 px-3 py-2 text-sm"><dt className="text-slate-500">{s.label}</dt><dd className="text-right font-semibold">{s.value}</dd></div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
      </Sheet>

      {me && (
        <CartSheet open={cartOpen} onClose={() => setCartOpen(false)} lines={lines} total={total} balance={me.painter.rewardPoints}
          setQty={setQty} defaults={{ name: me.painter.name, phone: me.painter.phone, address: me.painter.address ?? '', pincode: me.painter.pincode ?? '' }}
          onOrdered={(no, pts) => { update({}); setCartOpen(false); reloadMe(); reload(); toast(t('store.ordered', { no, pts: num(pts, lang) })); }}
          onUnavailable={() => { reload(); toast(t('store.unavailable'), 'bad'); }} />
      )}
    </div>
  );
}

function Stepper({ qty, max, onChange }: { qty: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="inline-flex items-center rounded-xl ring-2 ring-slate-200">
      <button aria-label="−" onClick={() => onChange(qty - 1)} className="grid h-12 w-12 place-items-center text-2xl font-bold text-navy">−</button>
      <span className="w-8 text-center font-mono text-lg font-bold" aria-live="polite">{qty}</span>
      <button aria-label="+" disabled={qty >= max} onClick={() => onChange(qty + 1)} className="grid h-12 w-12 place-items-center text-2xl font-bold text-navy disabled:opacity-30">+</button>
    </div>
  );
}

function CartSheet({ open, onClose, lines, total, balance, setQty, defaults, onOrdered, onUnavailable }: {
  open: boolean; onClose: () => void; lines: { item: StoreItem; qty: number }[]; total: number; balance: number;
  setQty: (id: string, n: number) => void; defaults: { name: string; phone: string; address: string; pincode: string };
  onOrdered: (orderNumber: string, points: number) => void; onUnavailable: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const [f, setF] = useState(defaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const short = Math.max(0, total - balance);
  const canOrder = lines.length > 0 && short === 0 && !busy;
  const memoDefaults = useMemo(() => defaults, [defaults]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refill the address when the sheet opens
    if (open) { setF(memoDefaults); setError(''); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: { orderNumber: string; totalPoints: number } }>('/painter/life-store/checkout', {
        method: 'POST',
        body: { items: lines.map((l) => ({ productId: l.item.id, quantity: l.qty })), recipientName: f.name, recipientPhone: f.phone, shippingAddress: f.address, pincode: f.pincode },
      });
      onOrdered(r.order.orderNumber, r.order.totalPoints);
    } catch (err) {
      const ae = err as ApiError;
      if (ae.code === 'stock_unavailable') {
        for (const it of (ae.details as { items: { productId: string; stock?: number }[] }).items) setQty(it.productId, it.stock ?? 0);
        onUnavailable();
      }
      setError(ae.code === 'offline' ? t('common.offline') : ae.code === 'insufficient_points' ? t('store.short', { n: num((ae.details as { shortfall: number }).shortfall, lang) }) : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('store.cart')} footer={
      <Button block type="submit" form="checkout" disabled={!canOrder}>{busy ? t('store.placing') : t('store.placeOrder', { pts: num(total, lang) })}</Button>
    }>
      {lines.length === 0 ? <p className="py-8 text-center text-slate-500">{t('store.cartEmpty')}</p> : (
        <form id="checkout" onSubmit={submit} className="space-y-4">
          <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
            {lines.map(({ item, qty }) => (
              <li key={item.id} className="flex items-center gap-3 p-3">
                <ItemImage item={item} className="h-14 w-14 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-navy">{item.name}</div>
                  <div className="font-mono text-sm text-amber-brand">{num(item.pointsPrice * qty, lang)} {t('common.pts')}</div>
                </div>
                <Stepper qty={qty} max={Math.min(item.stock, 20)} onChange={(n) => setQty(item.id, n)} />
              </li>
            ))}
          </ul>

          <dl className="space-y-1 rounded-2xl bg-slate-50 p-3 font-mono text-sm">
            <div className="flex justify-between"><dt className="font-sans text-slate-600">{t('store.total')}</dt><dd className="font-bold">{num(total, lang)}</dd></div>
            <div className="flex justify-between"><dt className="font-sans text-slate-600">{t('store.yourBalance')}</dt><dd>{num(balance, lang)}</dd></div>
            <div className={`flex justify-between border-t border-slate-200 pt-1 ${short ? 'text-bad' : 'text-emerald-700'}`}>
              <dt className="font-sans font-semibold">{short ? t('store.short', { n: num(short, lang) }) : t('store.after')}</dt>
              <dd className="font-bold">{short ? '' : num(balance - total, lang)}</dd>
            </div>
          </dl>

          <fieldset className="space-y-3">
            <legend className="mb-1 font-bold text-navy">{t('store.shipTo')}</legend>
            <Field label={t('store.recipient')}><Input required minLength={2} value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} autoComplete="name" /></Field>
            <Field label={t('store.recipientPhone')}><Input required type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))} className="font-mono" /></Field>
            <Field label={t('store.address')}><Input required minLength={10} value={f.address} onChange={(e) => setF((x) => ({ ...x, address: e.target.value }))} autoComplete="street-address" /></Field>
            <Field label={t('store.pincode')}><Input required inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={f.pincode} onChange={(e) => setF((x) => ({ ...x, pincode: e.target.value.replace(/\D/g, '') }))} className="font-mono" autoComplete="postal-code" /></Field>
          </fieldset>
          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
        </form>
      )}
    </Sheet>
  );
}
