'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input, Modal, Select, toast } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { imageSrc, LIFE_STORE_CATEGORIES, type LifeStoreItem } from '@/lib/types';

export function ItemForm({ item, onClose, onSaved }: { item: LifeStoreItem | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: item?.name ?? '', category: item?.category ?? LIFE_STORE_CATEGORIES[0], pointsPrice: String(item?.pointsPrice ?? ''),
    stock: String(item?.stock ?? 0), tag: item?.tag ?? '', rating: item?.rating != null ? String(item.rating) : '',
    imageUrl: item?.imageUrl ?? '', description: item?.description ?? '', active: item?.active ?? true,
  });
  const [specs, setSpecs] = useState<{ label: string; value: string }[]>(item?.specifications?.length ? item.specifications : [{ label: '', value: '' }]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const uploaded = f.imageUrl.startsWith('/');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (photo && photo.size > 2 * 1024 * 1024) return setError('Photo must be 2 MB or smaller');
    setBusy(true);
    setError('');
    const body = {
      name: f.name, category: f.category, pointsPrice: Number(f.pointsPrice), stock: Number(f.stock), tag: f.tag || null,
      rating: f.rating === '' ? null : Number(f.rating), imageUrl: f.imageUrl || null, description: f.description || null,
      specifications: specs.filter((s) => s.label.trim() && s.value.trim()), active: f.active,
    };
    try {
      const r = item
        ? await api<{ product: LifeStoreItem }>(`/admin/life-store/products/${item.id}`, { method: 'PATCH', body })
        : await api<{ product: LifeStoreItem }>('/admin/life-store/products', { method: 'POST', body });
      if (photo) {
        const form = new FormData();
        form.append('image', photo);
        await apiUpload(`/admin/life-store/products/${r.product.id}/image`, form);
      }
      toast(item ? `${f.name} updated` : `${f.name} added to the store`);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const localPreview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (localPreview) URL.revokeObjectURL(localPreview); }, [localPreview]);
  const preview = localPreview ?? imageSrc(f.imageUrl);

  return (
    <Modal open wide title={item ? `Edit ${item.name}` : 'Add Life Store item'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="item-form" disabled={busy}>{busy ? 'Saving…' : 'Save item'}</Button>
      </>
    }>
      <form id="item-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <Field label="Item name" className="sm:col-span-2"><Input required minLength={2} maxLength={160} value={f.name} onChange={set('name')} /></Field>
        <Field label="Category">
          <Select value={f.category} onChange={set('category')}>{LIFE_STORE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select>
        </Field>
        <Field label="Tag" hint="e.g. Bestseller, New, Top reward"><Input maxLength={40} value={f.tag} onChange={set('tag')} /></Field>
        <Field label="Points price"><Input required type="number" min={1} step={1} value={f.pointsPrice} onChange={set('pointsPrice')} className="font-mono" /></Field>
        <Field label="Stock" hint="0 shows the item as sold out"><Input required type="number" min={0} step={1} value={f.stock} onChange={set('stock')} className="font-mono" /></Field>
        <Field label="Rating (0–5)"><Input type="number" min={0} max={5} step={0.1} value={f.rating} onChange={set('rating')} /></Field>
        <Field label="Visible in the Painter App">
          <Select value={f.active ? 'yes' : 'no'} onChange={(e) => setF((x) => ({ ...x, active: e.target.value === 'yes' }))}><option value="yes">Yes — live</option><option value="no">No — hidden</option></Select>
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <textarea value={f.description} onChange={set('description')} maxLength={2000} rows={3}
            className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-mango/40" />
        </Field>

        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-semibold text-slate-600">Photo</div>
          <div className="flex items-center gap-3">
            <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-md bg-slate-100 text-xs text-slate-400">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : 'No photo'}
            </div>
            <div className="flex-1 space-y-2">
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
                className="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-semibold" />
              {!photo && <Input placeholder="…or an https:// image link" value={uploaded ? '' : f.imageUrl} onChange={set('imageUrl')} disabled={uploaded} />}
              {uploaded && !photo && <button type="button" className="text-xs font-semibold text-bad hover:underline" onClick={() => setF((x) => ({ ...x, imageUrl: '' }))}>Remove uploaded photo</button>}
              <div className="text-[11px] text-slate-500">JPEG, PNG or WebP, up to 2 MB.</div>
            </div>
          </div>
        </div>

        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-semibold text-slate-600">Specifications (shown in the product detail)</div>
          <div className="space-y-1.5">
            {specs.map((s, i) => (
              <div key={i} className="flex gap-2">
                <Input placeholder="Label, e.g. Warranty" value={s.label} maxLength={60} className="max-w-48"
                  onChange={(e) => setSpecs((xs) => xs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <Input placeholder="Value, e.g. 1 year" value={s.value} maxLength={200}
                  onChange={(e) => setSpecs((xs) => xs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <Button type="button" variant="ghost" aria-label="Remove row" onClick={() => setSpecs((xs) => xs.filter((_, j) => j !== i))}>✕</Button>
              </div>
            ))}
          </div>
          {specs.length < 20 && <Button type="button" size="sm" className="mt-2" onClick={() => setSpecs((xs) => [...xs, { label: '', value: '' }])}>+ Add row</Button>}
        </div>
      </form>
    </Modal>
  );
}
