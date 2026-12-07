'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input, Modal, Select, toast } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { DEALER_REGIONS } from '@/lib/types';
import { productLabel, REWARD_GRADIENT, REWARD_ICON, REWARD_LABEL, type RewardType, type Scheme, type SchemeProduct } from './shared';

const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const textarea = 'w-full rounded-md border border-slate-300 px-2.5 py-2 text-sm focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-mango/40';

export function SchemeForm({ scheme, onClose, onSaved }: { scheme: Scheme | null; onClose: () => void; onSaved: (s: Scheme) => void }) {
  const today = istToday();
  const [f, setF] = useState({
    title: scheme?.title ?? '', description: scheme?.description ?? '', rewardType: (scheme?.rewardType ?? 'trip') as RewardType,
    rewardDescription: scheme?.rewardDescription ?? '', targetMetric: scheme?.targetMetric ?? 'litres',
    targetValue: scheme ? String(scheme.targetValue) : '', startDate: scheme?.startDate ?? today, endDate: scheme?.endDate ?? '',
    minKycVerified: scheme?.minKycVerified ?? false,
  });
  const [allRegions, setAllRegions] = useState(!scheme?.eligibleRegions?.length);
  const [regions, setRegions] = useState<string[]>(scheme?.eligibleRegions ?? []);
  const [productIds, setProductIds] = useState<string[]>(scheme?.products?.map((p) => p.id) ?? []);
  const [banner, setBanner] = useState<File | null>(null);
  const [removeBanner, setRemoveBanner] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  // Dealers decided on these terms, so they cannot change once the scheme is published.
  const locked = scheme?.status === 'published';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (banner && banner.size > 2 * 1024 * 1024) return setError('Banner must be 2 MB or smaller');
    if (!allRegions && regions.length === 0) return setError('Pick at least one region, or choose "All regions"');
    if (f.endDate && f.startDate && f.endDate < f.startDate) return setError('End date must be on or after the start date');
    setBusy(true);
    setError('');
    const terms = {
      targetMetric: f.targetMetric, targetValue: Number(f.targetValue), eligibleRegions: allRegions ? null : regions,
      minKycVerified: f.minKycVerified, startDate: f.startDate, productIds,
    };
    const body = {
      title: f.title, description: f.description || null, rewardType: f.rewardType, rewardDescription: f.rewardDescription, endDate: f.endDate,
      ...(locked ? {} : terms),
    };
    try {
      let r = scheme
        ? await api<{ scheme: Scheme }>(`/admin/schemes/${scheme.id}`, { method: 'PATCH', body })
        : await api<{ scheme: Scheme }>('/admin/schemes', { method: 'POST', body });
      if (banner) {
        const form = new FormData();
        form.append('image', banner);
        r = await apiUpload<{ scheme: Scheme }>(`/admin/schemes/${r.scheme.id}/banner`, form);
      } else if (removeBanner && scheme?.bannerUrl) {
        r = await api<{ scheme: Scheme }>(`/admin/schemes/${r.scheme.id}/banner`, { method: 'DELETE' });
      }
      toast(scheme ? `${f.title} updated` : `${f.title} saved as a draft`);
      onSaved(r.scheme);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const localPreview = useMemo(() => (banner ? URL.createObjectURL(banner) : null), [banner]);
  useEffect(() => () => { if (localPreview) URL.revokeObjectURL(localPreview); }, [localPreview]);
  const existing = !removeBanner && scheme?.bannerUrl ? `/bff/api${scheme.bannerUrl}` : null;
  const preview = localPreview ?? existing;

  return (
    <Modal open wide title={scheme ? `Edit ${scheme.title}` : 'New painter scheme'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="scheme-form" disabled={busy}>{busy ? 'Saving…' : scheme ? 'Save changes' : 'Save as draft'}</Button>
      </>
    }>
      <form id="scheme-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        {locked && (
          <div className="sm:col-span-2">
            <Alert tone="warn">This scheme is live. Target, products, eligibility and start date are locked because dealers already decided on them. You can still change the wording, banner and extend the end date.</Alert>
          </div>
        )}

        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-semibold text-slate-600">Banner</div>
          <div className={`relative h-36 overflow-hidden rounded-lg bg-gradient-to-br ${REWARD_GRADIENT[f.rewardType]}`}>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full items-center gap-4 px-5 text-white">
                <span aria-hidden className="text-5xl drop-shadow">{REWARD_ICON[f.rewardType]}</span>
                <div>
                  <div className="text-lg font-extrabold leading-tight">{f.title || 'Scheme title'}</div>
                  <div className="text-sm text-white/85">{f.rewardDescription || 'Reward'}</div>
                  <div className="mt-1 text-[11px] text-white/70">No banner — the app shows this {REWARD_LABEL[f.rewardType].toLowerCase()} gradient</div>
                </div>
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Banner image"
              onChange={(e) => { setBanner(e.target.files?.[0] ?? null); setRemoveBanner(false); }}
              className="block text-xs file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-semibold" />
            {scheme?.bannerUrl && !banner && !removeBanner && (
              <button type="button" className="text-xs font-semibold text-bad hover:underline" onClick={() => setRemoveBanner(true)}>Remove banner</button>
            )}
            <span className="text-[11px] text-slate-500">JPEG, PNG or WebP, up to 2 MB · wide images (about 3:1) look best.</span>
          </div>
        </div>

        <Field label="Scheme title" className="sm:col-span-2"><Input required minLength={3} maxLength={160} value={f.title} onChange={set('title')} placeholder="e.g. Goa Trip for Top Painters" /></Field>
        <Field label="Reward type">
          <Select value={f.rewardType} onChange={set('rewardType')}>
            {(Object.keys(REWARD_LABEL) as RewardType[]).map((r) => <option key={r} value={r}>{REWARD_ICON[r]} {REWARD_LABEL[r]}</option>)}
          </Select>
        </Field>
        <Field label="Reward" hint="What the painter wins"><Input required minLength={2} maxLength={500} value={f.rewardDescription} onChange={set('rewardDescription')} placeholder="e.g. 3N/4D Goa trip with stay and meals" /></Field>
        <Field label="Details" className="sm:col-span-2" hint="Shown to dealers and painters: rules, how to qualify, delivery of rewards">
          <textarea value={f.description} onChange={set('description')} maxLength={4000} rows={3} className={textarea} />
        </Field>

        <Field label="Target measured in">
          <Select value={f.targetMetric} onChange={set('targetMetric')} disabled={locked}>
            <option value="litres">Litres (valid scans of litre packs)</option>
            <option value="points">Reward points earned from scans</option>
          </Select>
        </Field>
        <Field label={`Target (${f.targetMetric === 'litres' ? 'litres' : 'points'})`}>
          <Input required type="number" min={1} step="any" value={f.targetValue} onChange={set('targetValue')} className="font-mono" disabled={locked} />
        </Field>
        <Field label="Starts on" hint="Scans from this date (IST) count">
          <Input required type="date" value={f.startDate} onChange={set('startDate')} disabled={locked} />
        </Field>
        <Field label="Ends on" hint="Inclusive">
          <Input required type="date" value={f.endDate} min={locked ? today : f.startDate} onChange={set('endDate')} />
        </Field>

        <ProductPicker value={productIds} onChange={setProductIds} selected={scheme?.products ?? []} disabled={locked} />

        <fieldset className="sm:col-span-2" disabled={locked}>
          <legend className="mb-1 text-xs font-semibold text-slate-600">Eligible dealers</legend>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className="flex items-center gap-1.5"><input type="radio" checked={allRegions} onChange={() => setAllRegions(true)} /> All regions</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={!allRegions} onChange={() => setAllRegions(false)} /> Selected regions</label>
            {!allRegions && DEALER_REGIONS.map((r) => (
              <label key={r} className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1">
                <input type="checkbox" checked={regions.includes(r)}
                  onChange={(e) => setRegions((xs) => (e.target.checked ? [...xs, r] : xs.filter((x) => x !== r)))} /> {r}
              </label>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.minKycVerified} onChange={(e) => setF((x) => ({ ...x, minKycVerified: e.target.checked }))} />
            Only KYC-verified painters can join
          </label>
          <p className="mt-1 text-[11px] text-slate-500">On publishing, every active dealer in these regions gets the scheme to approve. Painters see it only after their dealer approves.</p>
        </fieldset>
      </form>
    </Modal>
  );
}

/**
 * Searchable multi-select of active, loyalty-eligible products, grouped by category. Nothing ticked = every product
 * counts. `selected` keeps products already on the scheme visible even if they were discontinued since.
 */
function ProductPicker({ value, onChange, selected, disabled }: {
  value: string[]; onChange: (ids: string[]) => void; selected: SchemeProduct[]; disabled: boolean;
}) {
  const [all, setAll] = useState<SchemeProduct[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    api<{ products: SchemeProduct[] }>('/admin/schemes/products').then((r) => setAll(r.products), (e: Error) => setLoadError(e.message));
  }, []);

  const products = useMemo(() => {
    const list = [...(all ?? [])];
    for (const p of selected) if (!list.some((x) => x.id === p.id)) list.push(p);
    return list;
  }, [all, selected]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const m = new Map<string, SchemeProduct[]>();
    for (const p of products) {
      if (q && !`${p.name} ${p.packSize} ${p.sku} ${p.category}`.toLowerCase().includes(q)) continue;
      m.set(p.category, [...(m.get(p.category) ?? []), p]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [products, search]);

  const toggle = (id: string, on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));
  const setGroup = (ids: string[], on: boolean) => onChange(on ? [...new Set([...value, ...ids])] : value.filter((x) => !ids.includes(x)));

  return (
    <fieldset className="sm:col-span-2" disabled={disabled}>
      <legend className="mb-1 text-xs font-semibold text-slate-600">Products that count</legend>
      <p className="mb-2 text-[11px] text-slate-500">
        {value.length === 0
          ? 'No product selected — scans of all products count toward this scheme.'
          : `Only scans of the ${value.length} selected product${value.length === 1 ? '' : 's'} count toward the target; other products do not.`}
      </p>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-navy ring-1 ring-amber-200">
              {byId.get(id) ? productLabel(byId.get(id)!) : 'Product'}
              {!disabled && <button type="button" aria-label="Remove product" className="text-slate-500 hover:text-bad" onClick={() => toggle(id, false)}>×</button>}
            </span>
          ))}
          {!disabled && <button type="button" className="text-xs font-semibold text-slate-500 hover:underline" onClick={() => onChange([])}>Clear (all products)</button>}
        </div>
      )}
      <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products by name, pack or SKU" aria-label="Search products" />
      <div className="mt-2 max-h-56 overflow-y-auto rounded-md border border-slate-200">
        {loadError ? <div className="p-3 text-xs text-bad">{loadError}</div>
          : !all ? <div className="p-3 text-xs text-slate-500">Loading products…</div>
          : groups.length === 0 ? <div className="p-3 text-xs text-slate-500">No products match.</div>
          : groups.map(([category, items]) => {
            const ids = items.map((p) => p.id);
            const allOn = ids.every((x) => value.includes(x));
            return (
              <div key={category} className="border-b border-slate-100 last:border-0">
                <label className="flex items-center gap-2 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <input type="checkbox" checked={allOn} onChange={(e) => setGroup(ids, e.target.checked)} /> {category}
                </label>
                {items.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50">
                    <input type="checkbox" checked={value.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                    <span className="flex-1">{p.name} <span className="text-slate-500">{p.packSize}</span></span>
                    <span className="font-mono text-[11px] text-slate-400">{p.sku}</span>
                  </label>
                ))}
              </div>
            );
          })}
      </div>
    </fieldset>
  );
}
