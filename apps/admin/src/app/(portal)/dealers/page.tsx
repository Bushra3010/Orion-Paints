'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Input, Kpi, PageHeader, Segmented, Select, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatINR, formatNum, formatVolume } from '@/lib/format';
import { DEALER_REGIONS, type Dealer, type SalesmanOption } from '@/lib/types';
import { DealerDetail } from './DealerDetail';
import { DealerForm } from './DealerForm';

interface ListResponse {
  dealers: Dealer[];
  summary: { litres: number; kg: number; turnover: number; dealersWithGaps: number };
  period: { timeframe: 'monthly' | 'yearly'; month: string; label: string };
  /** Empty for a signed-in salesman (they only ever see their own dealers). */
  salesmen: SalesmanOption[];
}

export default function DealersPage() {
  const can = useCan();
  const [timeframe, setTimeframe] = useState<'monthly' | 'yearly'>('monthly');
  const [month, setMonth] = useState('');
  const [region, setRegion] = useState('all');
  const [status, setStatus] = useState('all');
  const [salesmanId, setSalesmanId] = useState('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Dealer | 'new' | null>(null);
  const [detail, setDetail] = useState<Dealer | null>(null);
  const [statusChange, setStatusChange] = useState<{ dealer: Dealer; to: 'active' | 'hold' | 'archived' } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ timeframe, region, status, salesmanId });
    if (month) q.set('month', month);
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/dealers?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [timeframe, month, region, status, salesmanId, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function changeStatus() {
    if (!statusChange) return;
    setBusy(true);
    try {
      await api(`/admin/dealers/${statusChange.dealer.id}/status`, { method: 'PATCH', body: { status: statusChange.to } });
      toast(`${statusChange.dealer.name} is now ${statusChange.to}`);
      setStatusChange(null);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary;
  return (
    <>
      <PageHeader
        title="Dealers & Maal Khapat"
        subtitle={data ? `Paint moved per dealer · ${data.period.label}` : 'Paint moved per dealer'}
        actions={can('dealers', 'edit') && <Button variant="primary" onClick={() => setEditing('new')}>+ Add New Dealer</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented label="Timeframe" value={timeframe} onChange={setTimeframe} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly (FY)' }]} />
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="max-w-40" aria-label="Month" />
        <Select value={region} onChange={(e) => setRegion(e.target.value)} className="max-w-36" aria-label="Region">
          <option value="all">All regions</option>
          {DEALER_REGIONS.map((r) => <option key={r}>{r}</option>)}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-40" aria-label="Status">
          <option value="all">Active + on hold</option>
          <option value="active">Active</option>
          <option value="hold">On hold</option>
          <option value="archived">Archived</option>
        </Select>
        {(data?.salesmen.length ?? 0) > 0 && (
          <Select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)} className="max-w-48" aria-label="Salesman">
            <option value="all">All salesmen</option>
            {data!.salesmen.map((m) => <option key={m.id} value={m.id}>{m.name}{m.status !== 'active' ? ' (disabled)' : ''}</option>)}
            <option value="none">No salesman</option>
          </Select>
        )}
        <Input placeholder="Search name, code, city, district, phone…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search dealers" />
      </div>

      {s && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Dispatched volume" value={formatVolume(s.litres, s.kg)} sub="Factory orders dispatched or delivered" />
          <Kpi label="Turnover (ex-GST)" value={formatINR(s.turnover, true)} />
          <Kpi label="Dealers" value={formatNum(data!.dealers.length)} sub={region === 'all' ? 'All regions' : region} />
          <Kpi label="Dealers with product gaps" value={formatNum(s.dealersWithGaps)} sub="SKUs their territory buys but they don't" accent={s.dealersWithGaps > 0} />
        </div>
      )}

      <Card>
        {!data ? <Spinner /> : data.dealers.length === 0 ? <Empty>No dealers match these filters.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Dealer</th><th className={th}>District</th><th className={th}>Salesman</th><th className={`${th} text-right`}>Volume moved</th>
                  <th className={`${th} text-right`}>Turnover</th><th className={`${th} text-right`}>QR scans</th><th className={th}>Credit available</th>
                  <th className={th}>Product gaps</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.dealers.map((d) => {
                  const used = d.creditLimit ? 1 - d.creditAvailable / d.creditLimit : 0;
                  return (
                    <tr key={d.id}>
                      <td className={`${td} min-w-52`}>
                        <button onClick={() => setDetail(d)} className="text-left font-semibold text-navy hover:text-orange-ink hover:underline" title="Open product-wise breakdown">{d.name}</button>
                        <div className="font-mono text-xs text-slate-500">{d.code} · {d.city} · {d.region}</div>
                      </td>
                      <td className={`${td} whitespace-nowrap text-xs`}>{d.district ?? <span className="text-slate-400">—</span>}</td>
                      <td className={`${td} whitespace-nowrap text-xs`}>
                        {d.salesmanName ?? <span className="text-slate-400">Unassigned</span>}
                        {d.salesmanOverride && <div className="text-[11px] text-slate-500" title="Picked by hand, not by district">manual</div>}
                      </td>
                      <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatVolume(d.consumption!.litres, d.consumption!.kg)}</td>
                      <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(d.consumption!.turnover, true)}</td>
                      <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{formatNum(d.scanned!.scans)}<br /><span className="text-slate-500">{formatINR(d.scanned!.cashPaid, true)}</span></td>
                      <td className={`${td} min-w-36`}>
                        <div className="font-mono text-xs">{formatINR(d.creditAvailable, true)} <span className="text-slate-400">/ {formatINR(d.creditLimit, true)}</span></div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${used > 0.85 ? 'bg-bad' : used > 0.6 ? 'bg-warn' : 'bg-ok'}`} style={{ width: `${Math.min(100, Math.max(0, used * 100))}%` }} />
                        </div>
                      </td>
                      <td className={`${td} min-w-44`}>
                        {d.productGapCount ? (
                          <div className="flex flex-wrap gap-1">
                            {d.topProductGaps!.map((g) => <span key={g.sku} title={`${g.name} · ${g.category}`} className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 ring-1 ring-amber-600/20">{g.sku}</span>)}
                            {d.productGapCount > 3 && <span className="text-xs text-slate-500">+{d.productGapCount - 3}</span>}
                          </div>
                        ) : <span className="text-xs text-slate-400">None</span>}
                      </td>
                      <td className={td}><Badge tone={statusTone(d.status)}>{d.status}</Badge></td>
                      <td className={`${td} whitespace-nowrap`}>
                        <div className="flex justify-end gap-1">
                          {can('dealers', 'edit') && <Button size="sm" variant="ghost" onClick={() => setEditing(d)}>Edit</Button>}
                          {can('dealers', 'approve') && d.status !== 'active' && <Button size="sm" variant="ghost" onClick={() => setStatusChange({ dealer: d, to: 'active' })}>Activate</Button>}
                          {can('dealers', 'approve') && d.status === 'active' && <Button size="sm" variant="ghost" onClick={() => setStatusChange({ dealer: d, to: 'hold' })}>Hold</Button>}
                          {can('dealers', 'approve') && d.status !== 'archived' && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setStatusChange({ dealer: d, to: 'archived' })}>Archive</Button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && <DealerForm dealer={editing === 'new' ? null : editing} salesmen={data?.salesmen ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {detail && <DealerDetail dealer={detail} month={data?.period.month ?? month} onClose={() => setDetail(null)} onChanged={load} />}
      <ConfirmDialog
        open={!!statusChange}
        title={`${statusChange?.to === 'active' ? 'Activate' : statusChange?.to === 'hold' ? 'Put on hold' : 'Archive'} ${statusChange?.dealer.name ?? ''}?`}
        tone={statusChange?.to === 'active' ? 'primary' : 'danger'}
        confirmLabel={statusChange?.to === 'active' ? 'Activate dealer' : statusChange?.to === 'hold' ? 'Put on hold' : 'Archive dealer'}
        busy={busy}
        message={statusChange?.to === 'hold'
          ? <>QR redemptions and new factory orders from this dealer are <strong>blocked immediately</strong>. They can still sign in and see their history.</>
          : statusChange?.to === 'archived'
            ? <>The dealer can no longer sign in. All scans, orders and credit notes are kept for audit — nothing is deleted.</>
            : <>The dealer can redeem coupons and place orders again.</>}
        onConfirm={changeStatus}
        onClose={() => setStatusChange(null)}
      />
    </>
  );
}
