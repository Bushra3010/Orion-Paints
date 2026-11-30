'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Input, Kpi, PageHeader, Select, Spinner, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatNum } from '@/lib/format';
import { CATEGORY_ICON, imageSrc, LIFE_STORE_CATEGORIES, type LifeStoreItem } from '@/lib/types';
import { ItemForm } from './ItemForm';

type View = 'all' | 'live' | 'out_of_stock' | 'hidden' | 'archived';
interface ListResponse {
  products: LifeStoreItem[];
  stats: { total: number; live: number; outOfStock: number; hidden: number; archived: number; lowStock: number };
}

export default function LifeStorePage() {
  const can = useCan();
  const [view, setView] = useState<View>('all');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<LifeStoreItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<LifeStoreItem | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ view });
    if (category) q.set('category', category);
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/life-store/products?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [view, category, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function toggle(item: LifeStoreItem) {
    try {
      await api(`/admin/life-store/products/${item.id}`, { method: 'PATCH', body: { active: !item.active } });
      toast(item.active ? `${item.name} hidden from the app` : `${item.name} is live in the app`);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      const r = await api<{ removed: boolean; message?: string }>(`/admin/life-store/products/${removing.id}`, { method: 'DELETE' });
      toast(r.removed ? `${removing.name} deleted` : r.message ?? 'Archived');
      setRemoving(null);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const s = data?.stats;
  const edit = can('lifeStore', 'edit');

  return (
    <>
      <PageHeader title="Orion Life Store Catalog" subtitle="Reward merchandise painters buy with points · changes appear in the Painter App immediately"
        actions={edit && <Button variant="primary" onClick={() => setEditing('new')}>+ Add item</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Live in app" value={s ? formatNum(s.live) : '—'} sub={s ? `of ${formatNum(s.total)} catalogue items` : undefined} />
        <Kpi label="Out of stock" value={s ? formatNum(s.outOfStock) : '—'} sub="Shown as sold out" accent={Boolean(s?.outOfStock)} />
        <Kpi label="Low stock (1–5)" value={s ? formatNum(s.lowStock) : '—'} sub="Restock soon" />
        <Kpi label="Hidden" value={s ? formatNum(s.hidden) : '—'} sub={s ? `${formatNum(s.archived)} archived` : undefined} />
      </div>

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={view} onChange={setView} tabs={[
            { value: 'all', label: 'All' },
            { value: 'live', label: `Live (${s?.live ?? 0})` },
            { value: 'out_of_stock', label: `Out of stock (${s?.outOfStock ?? 0})` },
            { value: 'hidden', label: `Hidden (${s?.hidden ?? 0})` },
            { value: 'archived', label: `Archived (${s?.archived ?? 0})` },
          ]} />
        </div>
        <div className="flex flex-wrap gap-2 p-3">
          <Input placeholder="Search items or tags…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search items" />
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="max-w-56" aria-label="Category">
            <option value="">All categories</option>{LIFE_STORE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </div>
        {!data ? <Spinner /> : data.products.length === 0 ? <Empty>No items here.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Item</th><th className={th}>Category</th><th className={`${th} text-right`}>Points price</th>
                  <th className={`${th} text-right`}>Stock</th><th className={`${th} text-right`}>Redeemed</th><th className={th}>In app</th><th className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.products.map((p) => {
                  const src = imageSrc(p.imageUrl);
                  return (
                    <tr key={p.id} className={p.archivedAt ? 'opacity-60' : ''}>
                      <td className={`${td} min-w-72`}>
                        <div className="flex items-center gap-3">
                          <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-slate-100 text-xl">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span aria-hidden>{CATEGORY_ICON[p.category] ?? '🎁'}</span>}
                          </div>
                          <div>
                            <div className="font-medium text-navy">{p.name}</div>
                            <div className="flex items-center gap-1.5 text-xs text-slate-500">
                              {p.tag && <Badge tone="info">{p.tag}</Badge>}
                              {p.rating != null && <span>★ {p.rating}</span>}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`${td} text-xs`}>{p.category}</td>
                      <td className={`${td} text-right font-mono font-semibold`}>{formatNum(p.pointsPrice)} Pts</td>
                      <td className={`${td} text-right font-mono ${p.stock === 0 ? 'text-bad' : p.stock <= 5 ? 'text-amber-700' : ''}`}>{formatNum(p.stock)}</td>
                      <td className={`${td} text-right font-mono text-slate-600`}>{formatNum(p.unitsRedeemed ?? 0)}</td>
                      <td className={td}>
                        {p.archivedAt ? <Badge>archived</Badge> : !p.active ? <Badge tone="neutral">hidden</Badge> : p.stock === 0 ? <Badge tone="warn">sold out</Badge> : <Badge tone="ok">live</Badge>}
                      </td>
                      <td className={`${td} whitespace-nowrap text-right`}>
                        {edit && !p.archivedAt && (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" onClick={() => setEditing(p)}>Edit</Button>
                            <Button size="sm" variant="ghost" onClick={() => toggle(p)}>{p.active ? 'Hide' : 'Show'}</Button>
                            <Button size="sm" variant="ghost" className="text-bad" onClick={() => setRemoving(p)}>Delete</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && <ItemForm item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      <ConfirmDialog open={Boolean(removing)} title={`Delete ${removing?.name ?? 'item'}?`} confirmLabel="Delete" busy={busy}
        message="It disappears from the Painter App straight away. If painters have already ordered it, it is archived instead so their order history stays intact."
        onClose={() => setRemoving(null)} onConfirm={remove} />
    </>
  );
}
