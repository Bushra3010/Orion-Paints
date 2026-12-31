'use client';

import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageHeader, Segmented, Select, Spinner, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatINR, formatNum } from '@/lib/format';
import type { FamilyVariant, ProductFamily } from '@/lib/types';

/** How units read in the form; the stored values stay L / Kg (see the API). */
const UNIT_LABEL: Record<string, string> = { L: 'LTR', ML: 'ML', Kg: 'KG', GM: 'GM', PCS: 'PCS', BOX: 'BOX' };
const unitLabel = (u: string) => UNIT_LABEL[u] ?? u;
const PRESETS: { size: string; unit: string }[] = [
  { size: '20', unit: 'L' }, { size: '10', unit: 'L' }, { size: '4', unit: 'L' }, { size: '1', unit: 'L' }, { size: '900', unit: 'ML' },
  { size: '200', unit: 'ML' }, { size: '40', unit: 'Kg' }, { size: '25', unit: 'Kg' }, { size: '5', unit: 'Kg' }, { size: '500', unit: 'GM' },
  { size: '1', unit: 'PCS' }, { size: '1', unit: 'BOX' },
];

export default function ProductsPage() {
  const can = useCan();
  const [families, setFamilies] = useState<ProductFamily[] | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [units, setUnits] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProductFamily | 'new' | null>(null);
  const [removing, setRemoving] = useState<ProductFamily | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (search) q.set('search', search);
    if (category) q.set('category', category);
    try {
      const r = await api<{ families: ProductFamily[]; categories: string[]; units: string[] }>(`/admin/products/families?${q}`);
      setFamilies(r.families);
      setCategories(r.categories);
      setUnits(r.units);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [search, category]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function toggleActive(f: ProductFamily) {
    try {
      await api(`/admin/products/families/${f.id}/status`, { method: 'PATCH', body: { active: !f.active } });
      toast(`${f.name} ${f.active ? 'deactivated' : 'activated'}`);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      const r = await api<{ removed: boolean; message?: string }>(`/admin/products/families/${removing.id}`, { method: 'DELETE' });
      toast(r.removed ? `${removing.name} removed` : r.message ?? 'Deactivated');
      setRemoving(null);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const canEdit = can('products', 'edit');

  return (
    <>
      <PageHeader
        title="Products & SKUs"
        subtitle="Set each product up once — its bases and pack sizes. Dealers order Product → Base → Pack size."
        actions={canEdit && <Button variant="primary" onClick={() => setEditing('new')}>+ Add product</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <Input placeholder="Search product, code, base or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search products" />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="max-w-56" aria-label="Category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </Select>
          {families && <span className="ml-auto self-center text-xs text-slate-500">{families.length} products · {formatNum(families.reduce((a, f) => a + f.variants.length, 0))} SKUs</span>}
        </div>
        {!families ? <Spinner /> : families.length === 0 ? <Empty>No products match.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Product</th><th className={th}>Category</th><th className={th}>Base</th><th className={th}>Pack sizes</th>
                  <th className={`${th} text-right`}>Dealer price</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {families.map((f) => {
                  const live = f.variants.filter((v) => v.active);
                  const prices = live.map((v) => Number(v.dealerPrice));
                  const packs = [...new Set(f.variants.map((v) => v.packSize))];
                  return (
                    <Fragment key={f.id}>
                      <tr className={`cursor-pointer hover:bg-slate-50 ${f.active ? '' : 'bg-slate-50/60 text-slate-500'}`} onClick={() => setOpen(open === f.id ? null : f.id)}>
                        <td className={`${td} min-w-56`}>
                          <div className="flex items-center gap-2">
                            <span aria-hidden className="text-xs text-slate-400">{open === f.id ? '▾' : '▸'}</span>
                            <span className="h-3.5 w-3.5 shrink-0 rounded-sm ring-1 ring-black/10" style={{ background: f.colorSwatch }} />
                            <div>
                              <div className="font-medium text-ink">{f.name}</div>
                              <div className="font-mono text-[11px] text-slate-500">{f.code} · {f.variants.length} SKU{f.variants.length === 1 ? '' : 's'}</div>
                            </div>
                          </div>
                        </td>
                        <td className={`${td} whitespace-nowrap text-sm`}>{f.category}</td>
                        <td className={td}>
                          {f.baseApplicable ? <div className="flex max-w-56 flex-wrap gap-1">{f.bases.map((b) => <Badge key={b} tone="info">{b}</Badge>)}</div> : <span className="text-xs text-slate-500">No base</span>}
                        </td>
                        <td className={`${td} max-w-64 text-xs`}>{packs.join(' · ')}</td>
                        <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>
                          {prices.length ? (Math.min(...prices) === Math.max(...prices) ? formatINR(prices[0], true) : `${formatINR(Math.min(...prices), true)} – ${formatINR(Math.max(...prices), true)}`) : '—'}
                        </td>
                        <td className={td}><Badge tone={f.active ? 'ok' : 'neutral'}>{f.active ? 'active' : 'inactive'}</Badge></td>
                        <td className={`${td} whitespace-nowrap text-right`} onClick={(e) => e.stopPropagation()}>
                          {canEdit && (
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="ghost" onClick={() => setEditing(f)}>Edit</Button>
                              <Button size="sm" variant="ghost" onClick={() => toggleActive(f)}>{f.active ? 'Deactivate' : 'Activate'}</Button>
                              <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRemoving(f)}>Remove</Button>
                            </div>
                          )}
                        </td>
                      </tr>
                      {open === f.id && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-3 pb-3 pt-1">
                            <SkuTable variants={f.variants} showBase={f.baseApplicable} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <FamilyForm
          family={editing === 'new' ? null : editing}
          categories={categories}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name}?`}
        message={<>Packs with QR batches or orders are kept and the product is <strong>deactivated</strong> instead, so financial history stays intact. Unused packs are deleted permanently.</>}
        confirmLabel="Remove product"
        busy={busy}
        onConfirm={remove}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

function SkuTable({ variants, showBase }: { variants: FamilyVariant[]; showBase: boolean }) {
  return (
    <table className="w-full rounded-md bg-white text-xs ring-1 ring-slate-200">
      <thead className="bg-slate-50">
        <tr>
          <th className={th}>SKU</th>{showBase && <th className={th}>Base</th>}<th className={th}>Pack</th>
          <th className={`${th} text-right`}>MRP</th><th className={`${th} text-right`}>Dealer price</th>
          <th className={`${th} text-right`}>Coupon / points</th><th className={th}>Status</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {variants.map((v) => (
          <tr key={v.id} className={v.active ? '' : 'text-slate-400'}>
            <td className={`${td} font-mono font-semibold`}>{v.sku}</td>
            {showBase && <td className={td}>{v.base ?? '—'}</td>}
            <td className={td}>{v.packSize.replace(/ L$/, ' LTR').replace(/ Kg$/, ' KG')}</td>
            <td className={`${td} text-right font-mono`}>{v.mrp > 0 ? formatINR(v.mrp) : '—'}</td>
            <td className={`${td} text-right font-mono`}>{formatINR(v.dealerPrice)}</td>
            <td className={`${td} text-right font-mono`}>{v.eligibleLoyalty ? `${formatINR(v.defaultCashValue)} · ${formatNum(v.defaultPointsValue)} pts` : 'No QR'}</td>
            <td className={td}><Badge tone={v.active ? 'ok' : 'neutral'}>{v.active ? 'active' : 'inactive'}</Badge></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Add / edit product ───────────────────────────────────────────────────────────────────────────────────────────

interface Pack { key: string; size: string; unit: string; custom: string }
interface Cell { on: boolean; mrp: string; dealerPrice: string; cash: string; points: string; loyalty: boolean; sku?: string; used?: boolean }
const NO_BASE = '';
let seq = 0;
const newKey = () => `p${++seq}`;
const packUnit = (p: Pack) => (p.unit === 'other' ? p.custom.trim().toUpperCase() : p.unit);
const packId = (p: Pack) => `${Number(p.size)}|${packUnit(p).toLowerCase()}`;

function FamilyForm({ family, categories, units, onClose, onSaved }: {
  family: ProductFamily | null; categories: string[]; units: string[]; onClose: () => void; onSaved: () => void;
}) {
  const [info, setInfo] = useState({
    code: family?.code ?? '', name: family?.name ?? '', category: family?.category ?? categories[0] ?? 'Other',
    colorSwatch: family?.colorSwatch ?? '#FFB703', description: family?.description ?? '', active: family?.active ?? true,
  });
  const [baseApplicable, setBaseApplicable] = useState(family?.baseApplicable ?? false);
  const [bases, setBases] = useState<string[]>(family?.bases ?? []);
  const [baseDraft, setBaseDraft] = useState('');
  // Packs and cells start from the product's current SKUs.
  const initial = useMemo(() => {
    const packs: Pack[] = [];
    const cells: Record<string, Cell> = {};
    for (const v of family?.variants ?? []) {
      const size = String(parseFloat(v.packSize));
      const std = units.includes(v.unit);
      let p = packs.find((x) => packId(x) === `${Number(size)}|${v.unit.toLowerCase()}`);
      if (!p) {
        p = { key: newKey(), size, unit: std ? v.unit : 'other', custom: std ? '' : v.unit };
        packs.push(p);
      }
      cells[`${v.base ?? NO_BASE}|${p.key}`] = {
        on: v.active, mrp: v.mrp > 0 ? String(v.mrp) : '', dealerPrice: String(v.dealerPrice), cash: String(v.defaultCashValue), points: String(v.defaultPointsValue),
        loyalty: v.eligibleLoyalty, sku: v.sku, used: v.used,
      };
    }
    return { packs: packs.length ? packs : [{ key: newKey(), size: '20', unit: 'L', custom: '' }], cells };
  }, [family, units]);
  const [packs, setPacks] = useState<Pack[]>(initial.packs);
  const [cells, setCells] = useState<Record<string, Cell>>(initial.cells);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const rowsBases = baseApplicable ? bases : [NO_BASE];
  // A combination missing from an existing product was left out on purpose; one with a newly added base or pack starts ticked.
  const isNew = (b: string, p: Pack) => !family || !initial.packs.some((x) => x.key === p.key) || !(family.bases.includes(b) || (b === NO_BASE && !family.baseApplicable));
  const cellOf = (b: string, p: Pack): Cell => cells[`${b}|${p.key}`] ?? { on: isNew(b, p), mrp: '', dealerPrice: '', cash: '0', points: '0', loyalty: true };
  const setCell = (b: string, p: Pack, patch: Partial<Cell>) => setCells((c) => ({ ...c, [`${b}|${p.key}`]: { ...cellOf(b, p), ...patch } }));

  function addBase() {
    const b = baseDraft.trim().replace(/\s+/g, ' ');
    if (!b) return;
    if (bases.some((x) => x.toLowerCase() === b.toLowerCase())) return setError(`Base "${b}" is already listed.`);
    setBases((xs) => [...xs, b]);
    setBaseDraft('');
    setError('');
  }
  function renameBase(i: number, name: string) {
    const old = bases[i];
    setBases((xs) => xs.map((x, j) => (j === i ? name : x)));
    // Keep the base's prices when it is renamed.
    setCells((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => (k.startsWith(`${old}|`) ? [`${name}|${k.slice(old.length + 1)}`, v] : [k, v]))));
  }
  const addPack = (size = '', unit = 'L') => {
    if (size && packs.some((p) => packId(p) === `${Number(size)}|${unit.toLowerCase()}`)) return;
    setPacks((ps) => [...ps, { key: newKey(), size, unit, custom: '' }]);
  };

  /** Copies the first available row's prices into every other available row that has none yet. */
  function fillDown() {
    const all = rowsBases.flatMap((b) => packs.map((p) => ({ b, p, c: cellOf(b, p) })));
    const src = all.find((x) => x.c.on && x.c.dealerPrice);
    if (!src) return;
    setCells((c) => {
      const next = { ...c };
      for (const x of all) {
        if (!x.c.on || x.c.dealerPrice) continue;
        next[`${x.b}|${x.p.key}`] = { ...x.c, mrp: src.c.mrp, dealerPrice: src.c.dealerPrice, cash: src.c.cash, points: src.c.points, loyalty: src.c.loyalty };
      }
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (baseApplicable && !bases.length) return setError('Add at least one base, or set Base applicable to No.');
    for (const p of packs) {
      if (!(Number(p.size) > 0)) return setError('Every pack size needs a number greater than 0.');
      if (!packUnit(p)) return setError('Type the custom unit for every pack marked Other.');
    }
    if (new Set(packs.map(packId)).size !== packs.length) return setError('The same pack size is listed twice.');
    const variants = [];
    for (const b of rowsBases) {
      for (const p of packs) {
        const c = cellOf(b, p);
        if (!c.on) continue;
        const mrp = Number(c.mrp) || 0; // optional; 0 = not set
        const dealerPrice = Number(c.dealerPrice);
        const label = `${b ? `${b} · ` : ''}${p.size} ${unitLabel(packUnit(p))}`;
        if (!(dealerPrice > 0)) return setError(`Enter the dealer price for ${label}.`);
        if (mrp > 0 && dealerPrice > mrp) return setError(`Dealer price is above MRP for ${label}.`);
        variants.push({
          base: b || null, size: Number(p.size), unit: packUnit(p), mrp, dealerPrice, defaultCashValue: Number(c.cash) || 0,
          defaultPointsValue: Math.round(Number(c.points) || 0), eligibleLoyalty: c.loyalty, active: true,
        });
      }
    }
    if (!variants.length) return setError('Tick at least one available pack.');
    setBusy(true);
    try {
      const body = { ...info, description: info.description || null, baseApplicable, bases: baseApplicable ? bases : [], variants };
      type Saved = { created: string[]; removed?: string[]; deactivated?: string[] };
      const r = family
        ? await api<Saved>(`/admin/products/families/${family.id}`, { method: 'PUT', body })
        : await api<Saved>('/admin/products/families', { method: 'POST', body });
      const extra = [r.removed?.length && `${r.removed.length} removed`, r.deactivated?.length && `${r.deactivated.length} deactivated (in use)`].filter(Boolean).join(', ');
      toast(`${info.name} saved${r.created.length ? ` · ${r.created.length} new SKU${r.created.length === 1 ? '' : 's'}` : ''}${extra ? ` · ${extra}` : ''}`);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const unitOptions = [...units];
  const numIn = 'h-8 w-20 text-right font-mono text-xs';

  return (
    <Modal open wide title={family ? `Edit ${family.name}` : 'Add product'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="family-form" disabled={busy}>{busy ? 'Saving…' : 'Save product'}</Button>
      </>
    }>
      <form id="family-form" onSubmit={submit} className="space-y-5">
        {error && <Alert>{error}</Alert>}

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="1 · Product category">
            <Select value={info.category} onChange={(e) => setInfo({ ...info, category: e.target.value })}>{categories.map((c) => <option key={c}>{c}</option>)}</Select>
          </Field>
          <Field label="2 · Product name"><Input required maxLength={180} value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} placeholder="e.g. Orion ColourPlus Interior Emulsion" /></Field>
          <Field label="Product code" hint="Starts every SKU code, e.g. CPI → CPI-WB-20L">
            <Input required minLength={2} maxLength={12} pattern="[A-Za-z0-9]+" value={info.code} onChange={(e) => setInfo({ ...info, code: e.target.value.toUpperCase() })} className="font-mono" />
          </Field>
          <Field label="Shade swatch">
            <div className="flex gap-2">
              <input type="color" value={info.colorSwatch} onChange={(e) => setInfo({ ...info, colorSwatch: e.target.value.toUpperCase() })} className="h-9 w-12 cursor-pointer rounded border border-slate-300" aria-label="Swatch colour" />
              <Input value={info.colorSwatch} onChange={(e) => setInfo({ ...info, colorSwatch: e.target.value })} pattern="#[0-9A-Fa-f]{6}" className="font-mono" />
            </div>
          </Field>
          <Field label="Description (optional)" className="sm:col-span-2"><Input maxLength={2000} value={info.description} onChange={(e) => setInfo({ ...info, description: e.target.value })} /></Field>
        </section>

        <section className="rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-600">3 · Base applicable?</div>
              <p className="text-xs text-slate-500">Paints come in bases (White, Pastel, Deep…). Powders and hardware usually don’t — the dealer then goes straight to pack size.</p>
            </div>
            <Segmented label="Base applicable" value={baseApplicable ? 'yes' : 'no'} onChange={(v) => setBaseApplicable(v === 'yes')}
              options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
          </div>
          {baseApplicable && (
            <div className="mt-3">
              <div className="text-xs font-semibold text-slate-600">4 · Bases offered</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {bases.map((b, i) => (
                  <span key={i} className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-0.5 pl-1 pr-1.5 ring-1 ring-sky-200">
                    <input aria-label={`Base ${i + 1}`} value={b} onChange={(e) => renameBase(i, e.target.value)} className="w-28 bg-transparent px-1.5 text-xs font-semibold text-sky-800 outline-none" />
                    <button type="button" aria-label={`Remove ${b}`} onClick={() => setBases((xs) => xs.filter((_, j) => j !== i))} className="text-sky-700 hover:text-bad">✕</button>
                  </span>
                ))}
                <Input value={baseDraft} onChange={(e) => setBaseDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBase(); } }}
                  placeholder="e.g. Pastel Base" className="h-8 w-40 text-xs" aria-label="New base" />
                <Button type="button" size="sm" onClick={addBase}>+ Add base</Button>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-slate-200 p-3">
          <div className="text-xs font-semibold text-slate-600">6 · Pack sizes and unit</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {packs.map((p) => (
              <div key={p.key} className="flex items-center gap-1 rounded-md bg-slate-50 p-1 ring-1 ring-slate-200">
                <Input aria-label="Pack size" type="number" min={0} step="any" value={p.size} onChange={(e) => setPacks((ps) => ps.map((x) => (x.key === p.key ? { ...x, size: e.target.value } : x)))} className="h-8 w-20 text-right font-mono text-xs" />
                <Select aria-label="Unit" value={p.unit} onChange={(e) => setPacks((ps) => ps.map((x) => (x.key === p.key ? { ...x, unit: e.target.value } : x)))} className="h-8 w-24 text-xs">
                  {unitOptions.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
                  <option value="other">Other…</option>
                </Select>
                {p.unit === 'other' && <Input aria-label="Custom unit" value={p.custom} maxLength={12} placeholder="ROLL" onChange={(e) => setPacks((ps) => ps.map((x) => (x.key === p.key ? { ...x, custom: e.target.value } : x)))} className="h-8 w-20 text-xs uppercase" />}
                {packs.length > 1 && <button type="button" aria-label="Remove pack size" onClick={() => setPacks((ps) => ps.filter((x) => x.key !== p.key))} className="px-1 text-slate-400 hover:text-bad">✕</button>}
              </div>
            ))}
            <Button type="button" size="sm" onClick={() => addPack()}>+ Pack size</Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="text-[11px] text-slate-500">Quick add:</span>
            {PRESETS.map((p) => (
              <button key={`${p.size}${p.unit}`} type="button" onClick={() => addPack(p.size, p.unit)}
                className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100">{p.size} {unitLabel(p.unit)}</button>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-600">7–8 · Which packs are available{baseApplicable ? ' in each base' : ''}, and their prices</div>
              <p className="text-xs text-slate-500">Untick a pack a base does not come in. Dealers only see ticked combinations.</p>
            </div>
            <Button type="button" size="sm" onClick={fillDown}>Copy first prices to empty rows</Button>
          </div>
          {baseApplicable && !bases.length ? <p className="mt-3 text-xs text-slate-500">Add a base above to set its packs.</p> : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    {baseApplicable && <th className={th}>Base</th>}<th className={th}>Pack</th><th className={th}>Available</th>
                    <th className={`${th} text-right`}>MRP ₹ (optional)</th><th className={`${th} text-right`}>Dealer ₹</th>
                    <th className={`${th} text-right`}>Coupon ₹</th><th className={`${th} text-right`}>Points</th><th className={th}>QR</th><th className={th}>SKU</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rowsBases.map((b) => packs.map((p, pi) => {
                    const c = cellOf(b, p);
                    return (
                      <tr key={`${b}|${p.key}`} className={c.on ? '' : 'bg-slate-50/70 text-slate-400'}>
                        {baseApplicable && <td className={`${td} font-semibold ${pi ? 'text-transparent' : ''}`}>{b}</td>}
                        <td className={`${td} whitespace-nowrap`}>{p.size || '?'} {unitLabel(packUnit(p) || '?')}</td>
                        <td className={td}><input type="checkbox" aria-label={`${b} ${p.size} available`} checked={c.on} onChange={(e) => setCell(b, p, { on: e.target.checked })} className="h-4 w-4 accent-amber-brand" /></td>
                        <td className={`${td} text-right`}><Input aria-label="MRP" disabled={!c.on} type="number" min={0} step="0.01" value={c.mrp} onChange={(e) => setCell(b, p, { mrp: e.target.value })} className={`ml-auto ${numIn}`} /></td>
                        <td className={`${td} text-right`}><Input aria-label="Dealer price" disabled={!c.on} type="number" min={0} step="0.01" value={c.dealerPrice} onChange={(e) => setCell(b, p, { dealerPrice: e.target.value })} className={`ml-auto ${numIn}`} /></td>
                        <td className={`${td} text-right`}><Input aria-label="Coupon cash" disabled={!c.on || !c.loyalty} type="number" min={0} step="0.01" value={c.cash} onChange={(e) => setCell(b, p, { cash: e.target.value })} className={`ml-auto ${numIn}`} /></td>
                        <td className={`${td} text-right`}><Input aria-label="Points" disabled={!c.on || !c.loyalty} type="number" min={0} step={1} value={c.points} onChange={(e) => setCell(b, p, { points: e.target.value })} className={`ml-auto ${numIn}`} /></td>
                        <td className={td}><input type="checkbox" aria-label="Loyalty QR" disabled={!c.on} checked={c.loyalty} onChange={(e) => setCell(b, p, { loyalty: e.target.checked })} className="h-4 w-4 accent-amber-brand" /></td>
                        <td className={`${td} whitespace-nowrap font-mono text-[11px] text-slate-500`}>{c.sku ?? (c.on ? 'new' : '')}{c.sku && !c.on && c.used ? ' · will deactivate' : c.sku && !c.on ? ' · will delete' : ''}</td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={info.active} onChange={(e) => setInfo({ ...info, active: e.target.checked })} className="h-4 w-4 accent-amber-brand" /> Active (dealers can order it)</label>
      </form>
    </Modal>
  );
}
