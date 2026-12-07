'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Field, Input, Modal, PageHeader, Select, Spinner, td, th, toast } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatINR, formatNum } from '@/lib/format';
import type { Product } from '@/lib/types';

type Form = Omit<Product, 'id' | 'description'> & { description: string };
const EMPTY: Form = {
  sku: '', name: '', category: 'Interior Luxury Emulsion', packSize: '20 L', unit: 'L', packVolumeLitres: 20, mrp: 0, dealerPrice: 0,
  defaultCashValue: 0, defaultPointsValue: 0, eligibleLoyalty: true, active: true, colorSwatch: '#FFB703', description: '',
};

export default function ProductsPage() {
  const can = useCan();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [removing, setRemoving] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (search) q.set('search', search);
    if (category) q.set('category', category);
    try {
      const r = await api<{ products: Product[]; categories: string[] }>(`/admin/products?${q}`);
      setProducts(r.products);
      setCategories(r.categories);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [search, category]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function toggleActive(p: Product) {
    try {
      await api(`/admin/products/${p.id}`, { method: 'PATCH', body: { active: !p.active } });
      toast(`${p.sku} ${p.active ? 'deactivated' : 'activated'}`);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      const r = await api<{ removed: boolean; message?: string }>(`/admin/products/${removing.id}`, { method: 'DELETE' });
      toast(r.removed ? `${removing.sku} removed` : r.message ?? 'Deactivated');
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
        subtitle="Paint catalogue with dealer pricing and default coupon rewards per bucket"
        actions={canEdit && <Button variant="primary" onClick={() => setEditing('new')}>+ Add New SKU</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <Input placeholder="Search SKU or name…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search products" />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="max-w-56" aria-label="Category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </div>
        {!products ? <Spinner /> : products.length === 0 ? <Empty>No products match.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>SKU</th><th className={th}>Product</th><th className={th}>Category</th><th className={th}>Pack</th>
                  <th className={`${th} text-right`}>MRP / dealer</th>
                  <th className={`${th} text-right`}>Reward / bucket</th>
                  <th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p.id} className={p.active ? '' : 'bg-slate-50/60 text-slate-500'}>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        <span className="h-3.5 w-3.5 shrink-0 rounded-sm ring-1 ring-black/10" style={{ background: p.colorSwatch }} />
                        <span className="font-mono text-xs font-semibold">{p.sku}</span>
                      </div>
                    </td>
                    <td className={`${td} min-w-44`}>
                      <div className="font-medium text-ink">{p.name}</div>
                      {!p.eligibleLoyalty && <div className="text-xs text-slate-500">Not loyalty eligible</div>}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{p.category}</td>
                    <td className={`${td} whitespace-nowrap`}>{p.packSize}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatINR(p.mrp, true)}<br /><span className="text-slate-500">{formatINR(p.dealerPrice, true)}</span></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatINR(p.defaultCashValue)}<br /><span className="text-slate-500">{formatNum(p.defaultPointsValue)} Pts</span></td>
                    <td className={td}><Badge tone={p.active ? 'ok' : 'neutral'}>{p.active ? 'active' : 'inactive'}</Badge></td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>Edit</Button>
                          <Button size="sm" variant="ghost" onClick={() => toggleActive(p)}>{p.active ? 'Deactivate' : 'Activate'}</Button>
                          <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRemoving(p)}>Remove</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <ProductForm
          product={editing === 'new' ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.sku}?`}
        message={<>If this SKU has QR batches or orders it will be <strong>deactivated</strong> instead, so its financial history is kept. Otherwise it is deleted permanently.</>}
        confirmLabel="Remove SKU"
        busy={busy}
        onConfirm={remove}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

function ProductForm({ product, categories, onClose, onSaved }: { product: Product | null; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Form>(product ? { ...product, description: product.description ?? '' } : EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const num = (k: keyof Form) => ({ type: 'number', min: 0, step: 'any', required: true, value: String(f[k]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, (e.target.value === '' ? 0 : Number(e.target.value)) as never) });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.dealerPrice > f.mrp) return setError('Dealer price cannot be higher than MRP.');
    setBusy(true);
    setError('');
    const body = { ...f, description: f.description || null };
    try {
      if (product) await api(`/admin/products/${product.id}`, { method: 'PATCH', body });
      else await api('/admin/products', { method: 'POST', body });
      toast(product ? `${f.sku} updated` : `${f.sku} added to catalogue`);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'duplicate' ? `SKU ${f.sku} already exists.` : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={product ? `Edit ${product.sku}` : 'Add New SKU'} onClose={onClose} wide footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="product-form" disabled={busy}>{busy ? 'Saving…' : 'Save SKU'}</Button>
      </>
    }>
      <form id="product-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <Field label="SKU code" hint="Letters, digits and hyphens. Used in QR serials.">
          <Input required value={f.sku} onChange={(e) => set('sku', e.target.value.toUpperCase())} className="font-mono" maxLength={40} />
        </Field>
        <Field label="Category">
          <Select value={f.category} onChange={(e) => set('category', e.target.value)}>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Product name" className="sm:col-span-2"><Input required value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={180} /></Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Pack size"><Input required value={f.packSize} onChange={(e) => set('packSize', e.target.value)} placeholder={f.unit === 'ML' ? '900 ML' : f.unit === 'Kg' ? '40 Kg' : '20 L'} /></Field>
          <Field label="Unit">
            <Select value={f.unit} onChange={(e) => set('unit', e.target.value as 'L' | 'Kg' | 'ML')}><option>L</option><option>ML</option><option>Kg</option></Select>
          </Field>
          {f.unit === 'ML' ? (
            // Stored in litres (900 ML = 0.9 L) so litre totals, schemes and analytics stay consistent.
            <Field label="Volume (ML)" hint={f.packVolumeLitres ? `= ${f.packVolumeLitres} L` : undefined}>
              <Input type="number" min={1} step="any" required value={f.packVolumeLitres ? String(Math.round(f.packVolumeLitres * 1000 * 1000) / 1000) : ''}
                onChange={(e) => set('packVolumeLitres', (e.target.value === '' ? 0 : Number(e.target.value) / 1000) as never)} />
            </Field>
          ) : (
            <Field label={f.unit === 'Kg' ? 'Weight (Kg)' : 'Volume (L)'}><Input {...num('packVolumeLitres')} min={0.01} /></Field>
          )}
        </div>
        <Field label="Shade swatch">
          <div className="flex gap-2">
            <input type="color" value={f.colorSwatch} onChange={(e) => set('colorSwatch', e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded border border-slate-300" aria-label="Swatch colour" />
            <Input value={f.colorSwatch} onChange={(e) => set('colorSwatch', e.target.value)} pattern="#[0-9A-Fa-f]{6}" className="font-mono" />
          </div>
        </Field>
        <Field label="MRP (₹)"><Input {...num('mrp')} /></Field>
        <Field label="Dealer price (₹)"><Input {...num('dealerPrice')} /></Field>
        <Field label="Default coupon cash (₹)" hint="Paid by the dealer to the painter per bucket"><Input {...num('defaultCashValue')} /></Field>
        <Field label="Default reward points"><Input {...num('defaultPointsValue')} step={1} /></Field>
        <Field label="Description" className="sm:col-span-2"><Input value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.eligibleLoyalty} onChange={(e) => set('eligibleLoyalty', e.target.checked)} className="h-4 w-4 accent-amber-brand" /> Eligible for loyalty QR coupons</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} className="h-4 w-4 accent-amber-brand" /> Active</label>
      </form>
    </Modal>
  );
}
