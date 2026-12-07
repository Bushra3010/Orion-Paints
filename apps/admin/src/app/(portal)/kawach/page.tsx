'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Card, Empty, Field, Input, Kpi, PageHeader, Spinner, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatINR, formatNum } from '@/lib/format';
import type { KawachPolicy, KawachSettings } from '@/lib/types';
import { KawachDetail } from './KawachDetail';
import { KAWACH_COVERS, KAWACH_LABEL, KAWACH_MAX_COVER, KAWACH_MIN_COVER, kawachTone } from './shared';

type Filter = 'pending_submission' | 'submitted_to_insurer' | 'active' | 'expiring' | 'expired' | 'cancelled' | 'all';
interface ListResponse { policies: KawachPolicy[]; statusCounts: { status: string; n: number }[]; settings: KawachSettings }

export default function KawachPage() {
  const can = useCan();
  const [filter, setFilter] = useState<Filter>('pending_submission');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ status: filter });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/kawach?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const count = (s: string) => data?.statusCounts.find((c) => c.status === s)?.n ?? 0;
  const pending = data?.policies.filter((p) => p.status === 'pending_submission') ?? [];
  const allSelected = pending.length > 0 && pending.every((p) => selected.has(p.id));

  async function forwardSelected() {
    setBusy(true);
    try {
      const r = await api<{ forwarded: number }>('/admin/kawach/forward', { method: 'POST', body: { ids: [...selected] } });
      toast(`${r.forwarded} application${r.forwarded === 1 ? '' : 's'} forwarded to the insurer desk`);
      setSelected(new Set());
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Orion Suraksha Kawach" subtitle={`Cashless medical cover for the registered painter only (family not covered) · up to ${formatINR(KAWACH_MAX_COVER, true)} · at our insurance partner's network (tie-up) hospitals · applications → insurer desk → card issued`}
        actions={can('kawach', 'export') && (
          <a className={buttonClass('secondary')} href="/bff/api/admin/kawach/insurer-packet" download>⬇ Insurer packet (CSV)</a>
        )} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Awaiting forwarding" value={formatNum(count('pending_submission'))} sub="Points already deducted" accent={count('pending_submission') > 0} />
        <Kpi label="With insurer desk" value={formatNum(count('submitted_to_insurer'))} sub="Waiting for policy PDF" />
        <Kpi label="Active covers" value={formatNum(count('active'))} sub={`${formatNum(count('expiring'))} expiring in 30 days`} />
        <PremiumCard settings={data?.settings ?? null} canEdit={can('kawach', 'edit')} onSaved={load} />
      </div>

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={filter} onChange={(v) => { setFilter(v); setSelected(new Set()); }} tabs={[
            { value: 'pending_submission', label: `Applied (${count('pending_submission')})` },
            { value: 'submitted_to_insurer', label: `With insurer (${count('submitted_to_insurer')})` },
            { value: 'active', label: `Active (${count('active')})` },
            { value: 'expiring', label: `Expiring soon (${count('expiring')})` },
            { value: 'expired', label: `Expired (${count('expired')})` },
            { value: 'cancelled', label: `Cancelled (${count('cancelled')})` },
            { value: 'all', label: 'All' },
          ]} />
        </div>
        <div className="flex flex-wrap items-center gap-2 p-3">
          <Input placeholder="Painter, mobile, policy or member ID…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" aria-label="Search Kawach" />
          {can('kawach', 'edit') && selected.size > 0 && (
            <Button variant="primary" disabled={busy} onClick={forwardSelected}>Forward {selected.size} to Insurer Desk</Button>
          )}
        </div>
        {!data ? <Spinner /> : data.policies.length === 0 ? <Empty>Nothing here.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  {can('kawach', 'edit') && pending.length > 0 && (
                    <th className={`${th} w-8`}>
                      <input type="checkbox" aria-label="Select all awaiting forwarding" checked={allSelected}
                        onChange={() => setSelected(allSelected ? new Set() : new Set(pending.map((p) => p.id)))} />
                    </th>
                  )}
                  <th className={th}>Painter</th><th className={th}>KYC</th><th className={th}>Nominee</th><th className={th}>Dealer</th>
                  <th className={th}>Requested</th><th className={`${th} text-right`}>Points</th><th className={th}>Policy / cover (painter only)</th><th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.policies.map((p) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(p.id)}>
                    {can('kawach', 'edit') && pending.length > 0 && (
                      <td className={td} onClick={(e) => e.stopPropagation()}>
                        {p.status === 'pending_submission' && (
                          <input type="checkbox" aria-label={`Select ${p.painterName}`} checked={selected.has(p.id)}
                            onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
                        )}
                      </td>
                    )}
                    <td className={`${td} min-w-44`}><button className="font-medium text-navy hover:underline">{p.painterName}</button><div className="font-mono text-xs text-slate-500">{p.painterPhone} · {p.painterCity}</div></td>
                    <td className={td}><Badge tone={p.kycStatus === 'verified' ? 'ok' : p.kycStatus === 'rejected' ? 'bad' : 'warn'}>{p.kycStatus}</Badge></td>
                    <td className={`${td} text-xs`}>{p.nominee?.name ?? '—'}<div className="text-slate-500">{p.nominee?.relation}</div></td>
                    <td className={`${td} text-xs`}>{p.dealerName ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(p.requestDate)}{p.renewalOf && <div className="text-slate-500">Renewal</div>}</td>
                    <td className={`${td} text-right font-mono`}>{formatNum(p.annualPointsCost)}</td>
                    <td className={`${td} text-xs`}>
                      {p.policyNumber ? <><span className="font-mono">{p.policyNumber}</span><div className="text-slate-500">{formatDate(p.issuedDate)} – {formatDate(p.expiryDate)}</div></> : '—'}
                      <div className="text-slate-500">{formatINR(p.coverageAmount, true)} · painter only</div>
                    </td>
                    <td className={td}><Badge tone={kawachTone(p.effectiveStatus)}>{KAWACH_LABEL[p.effectiveStatus] ?? p.effectiveStatus}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {openId && <KawachDetail id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </>
  );
}

function PremiumCard({ settings, canEdit, onSaved }: { settings: KawachSettings | null; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [cost, setCost] = useState('');
  const [cover, setCover] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/admin/kawach/settings', { method: 'PATCH', body: { annualPointsCost: Number(cost), coverageAmount: Number(cover) } });
      toast(`Plan set to ${formatNum(Number(cost))} points/year for ${formatINR(Number(cover), true)} cover · applies to new enrolments and renewals`);
      setEditing(false);
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  function startEdit() {
    if (!settings) return;
    setCost(String(settings.annualPointsCost));
    setCover(String(settings.coverageAmount));
    setEditing(true);
  }
  return (
    <div className="rounded-lg border border-mango bg-mango/10 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Annual premium · cover</div>
        {canEdit && settings && !editing && (
          <button className="text-xs font-semibold text-orange-ink hover:underline" onClick={startEdit}>Change</button>
        )}
      </div>
      {editing ? (
        <form onSubmit={save} className="mt-1.5 space-y-1.5">
          <div className="flex items-end gap-1.5">
            <Field label="Points per year" className="w-28"><Input autoFocus required type="number" min={1} step={1} value={cost} onChange={(e) => setCost(e.target.value)} className="font-mono" /></Field>
            <Field label={`Painter cover (₹, max ${formatINR(KAWACH_MAX_COVER, true)})`} className="w-40"><Input required type="number" min={KAWACH_MIN_COVER} max={KAWACH_MAX_COVER} step={1} value={cover} onChange={(e) => setCover(e.target.value)} className="font-mono" /></Field>
          </div>
          <div className="text-[11px] text-slate-500">Cashless cover for the painter only. Applies to new enrolments and renewals only.</div>
          <div className="flex gap-1.5">
            <Button type="submit" size="sm" variant="primary" disabled={busy}>Save</Button>
            <Button type="button" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <>
          <div className="mt-1.5 font-mono text-xl font-bold text-navy">{settings ? `${formatNum(settings.annualPointsCost)} Pts` : '—'}</div>
          <div className="mt-1 text-xs text-slate-500">
            {settings ? `${formatINR(settings.coverageAmount, true)} cashless · helpline ${settings.helpline}` : ' '}
            {settings && <div className="font-medium text-slate-600">{KAWACH_COVERS}</div>}
            {settings?.updatedBy && <div>Changed {formatDate(settings.updatedAt)} by {settings.updatedBy}</div>}
          </div>
        </>
      )}
    </div>
  );
}
