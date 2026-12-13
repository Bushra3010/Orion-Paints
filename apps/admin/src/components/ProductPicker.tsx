'use client';

import { useMemo, useState } from 'react';
import { formatINR } from '@/lib/format';
import type { CatalogFamily } from '@/lib/types';
import { Button, Input, Select } from './ui';

export interface PickedLine { productId: string; quantity: number; unitPrice?: number; label: string; dealerPrice: number }

const nice = (pack: string) => pack.replace(/ L$/, ' LTR').replace(/ Kg$/, ' KG');

/**
 * Product → Base → Pack size → Quantity → Add. The base step only appears for products that have bases.
 * With `priceEditable` (HQ adding to an order) the unit price can be changed from the dealer price.
 */
export function ProductPicker({ families, onAdd, priceEditable }: { families: CatalogFamily[]; onAdd: (l: PickedLine) => void; priceEditable?: boolean }) {
  const [search, setSearch] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [base, setBase] = useState('');
  const [variantId, setVariantId] = useState('');
  const [qty, setQty] = useState('1');
  const [price, setPrice] = useState('');

  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return s ? families.filter((f) => `${f.name} ${f.code} ${f.category}`.toLowerCase().includes(s)) : families;
  }, [families, search]);
  const fam = families.find((f) => f.id === familyId);
  const packs = fam ? fam.variants.filter((v) => !fam.baseApplicable || v.base === base) : [];
  const variant = packs.find((v) => v.id === variantId);

  const pickFamily = (id: string) => {
    setFamilyId(id);
    const f = families.find((x) => x.id === id);
    const b = f?.baseApplicable ? (f.bases.length === 1 ? f.bases[0] : '') : '';
    setBase(b);
    const list = f ? f.variants.filter((v) => !f.baseApplicable || v.base === b) : [];
    setVariantId(list.length === 1 ? list[0].id : '');
    setPrice('');
  };
  const pickBase = (b: string) => {
    setBase(b);
    const list = fam ? fam.variants.filter((v) => v.base === b) : [];
    setVariantId(list.length === 1 ? list[0].id : '');
  };

  function add() {
    if (!fam || !variant) return;
    const q = Math.max(1, Math.min(10_000, Math.floor(Number(qty) || 0)));
    const p = priceEditable && price !== '' ? Number(price) : undefined;
    onAdd({
      productId: variant.id, quantity: q, unitPrice: p, dealerPrice: variant.dealerPrice,
      label: `${fam.name}${variant.base ? ` · ${variant.base}` : ''} · ${nice(variant.packSize)}`,
    });
    setVariantId(fam.baseApplicable ? '' : variantId);
    setQty('1');
    setPrice('');
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr]">
        <Input placeholder="Search product…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search product" />
        <Select aria-label="Product" value={familyId} onChange={(e) => pickFamily(e.target.value)}>
          <option value="">1 · Select product…</option>
          {[...new Set(shown.map((f) => f.category))].map((c) => (
            <optgroup key={c} label={c}>{shown.filter((f) => f.category === c).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>
          ))}
        </Select>
      </div>
      {fam && (
        <>
          {fam.baseApplicable && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">2 · Select base</div>
              <div className="flex flex-wrap gap-1.5">
                {fam.bases.map((b) => (
                  <button key={b} type="button" onClick={() => pickBase(b)} aria-pressed={base === b}
                    className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${base === b ? 'bg-navy text-mango ring-navy' : 'bg-white text-ink ring-slate-300 hover:bg-slate-100'}`}>{b}</button>
                ))}
              </div>
            </div>
          )}
          {(!fam.baseApplicable || base) && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{fam.baseApplicable ? '3' : '2'} · Select pack size</div>
              <div className="flex flex-wrap gap-1.5">
                {packs.map((v) => (
                  <button key={v.id} type="button" onClick={() => setVariantId(v.id)} aria-pressed={variantId === v.id}
                    className={`rounded-lg px-3 py-1.5 text-left text-xs ring-1 ${variantId === v.id ? 'bg-navy text-white ring-navy' : 'bg-white text-ink ring-slate-300 hover:bg-slate-100'}`}>
                    <span className="block font-semibold">{nice(v.packSize)}</span>
                    <span className={`block font-mono ${variantId === v.id ? 'text-mango' : 'text-slate-500'}`}>{formatINR(v.dealerPrice)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {variant && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Quantity (packs)</span>
                <Input type="number" min={1} max={10000} step={1} value={qty} onChange={(e) => setQty(e.target.value)} className="w-24 text-right font-mono" /></label>
              {priceEditable && (
                <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Unit price ₹ (blank = dealer price)</span>
                  <Input type="number" min={0} step="0.01" value={price} placeholder={String(variant.dealerPrice)} onChange={(e) => setPrice(e.target.value)} className="w-36 text-right font-mono" /></label>
              )}
              <Button type="button" variant="primary" onClick={add}>Add to order</Button>
              <span className="pb-2 font-mono text-xs text-slate-500">{variant.sku}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The lines picked so far, with remove buttons and the running total. */
export function PickedLines({ lines, onRemove }: { lines: PickedLine[]; onRemove: (i: number) => void }) {
  if (!lines.length) return <p className="text-xs text-slate-500">Nothing added yet.</p>;
  const total = lines.reduce((a, l) => a + (l.unitPrice ?? l.dealerPrice) * l.quantity, 0);
  return (
    <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
      {lines.map((l, i) => (
        <li key={i} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
          <span>{l.quantity} × {l.label}{l.unitPrice !== undefined && <span className="ml-1 text-xs text-amber-700">@ {formatINR(l.unitPrice)}</span>}</span>
          <span className="flex items-center gap-2">
            <span className="font-mono">{formatINR((l.unitPrice ?? l.dealerPrice) * l.quantity)}</span>
            <button type="button" aria-label="Remove line" onClick={() => onRemove(i)} className="text-slate-400 hover:text-bad">✕</button>
          </span>
        </li>
      ))}
      <li className="flex justify-between bg-slate-50 px-3 py-2 text-sm font-bold text-navy"><span>Total</span><span className="font-mono">{formatINR(total)}</span></li>
    </ul>
  );
}
