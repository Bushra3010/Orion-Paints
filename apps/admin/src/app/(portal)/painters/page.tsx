'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, Empty, Input, Kpi, PageHeader, Select, Spinner, statusTone, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatNum } from '@/lib/format';
import { DEALER_REGIONS, type Painter } from '@/lib/types';
import { PainterDetail } from './PainterDetail';
import { PainterForm } from './PainterForm';
import { Avatar } from './Avatar';
import { kawachLabel, kawachTone } from './shared';

interface ListResponse {
  painters: Painter[]; total: number; page: number; pageSize: number;
  summary: { total: number; active: number; hold: number; kycPending: number; kycRejected: number; pointsOutstanding: number };
}

export default function PaintersPage() {
  const can = useCan();
  const [search, setSearch] = useState('');
  const [kyc, setKyc] = useState('all');
  const [status, setStatus] = useState('all');
  const [kawach, setKawach] = useState('all');
  const [region, setRegion] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ kyc, status, kawach, page: String(page), pageSize: '100' });
    if (search.trim()) q.set('search', search.trim());
    if (region) q.set('region', region);
    try {
      setData(await api<ListResponse>(`/admin/painters?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [search, kyc, status, kawach, region, page]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const s = data?.summary;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  return (
    <>
      <PageHeader title="Painters Directory" subtitle="Painter roster, KYC verification, wallets and Suraksha Kawach status"
        actions={can('painters', 'edit') && <Button variant="primary" onClick={() => setEnrolling(true)}>+ Enroll New Painter</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Painters" value={s ? formatNum(s.total) : '—'} sub={s ? `${formatNum(s.active)} active · ${formatNum(s.hold)} on hold` : undefined} />
        <Kpi label="KYC pending" value={s ? formatNum(s.kycPending) : '—'} sub="Awaiting verification" accent={Boolean(s?.kycPending)} />
        <Kpi label="KYC rejected" value={s ? formatNum(s.kycRejected) : '—'} sub="Cannot redeem points" />
        <Kpi label="Points outstanding" value={s ? `${formatNum(s.pointsOutstanding)} Pts` : '—'} sub="Unspent wallet balances" />
      </div>

      <Card>
        <div className="flex flex-wrap gap-2 p-3">
          <Input placeholder="Name, mobile or dealer…" value={search} onChange={(e) => reset(setSearch)(e.target.value)} className="max-w-xs" aria-label="Search painters" />
          <Select value={kyc} onChange={(e) => reset(setKyc)(e.target.value)} className="max-w-40" aria-label="KYC status">
            <option value="all">All KYC</option><option value="pending">KYC pending</option><option value="verified">Verified</option><option value="rejected">Rejected</option>
          </Select>
          <Select value={status} onChange={(e) => reset(setStatus)(e.target.value)} className="max-w-40" aria-label="Account status">
            <option value="all">Active &amp; hold</option><option value="active">Active</option><option value="hold">On hold</option><option value="archived">Archived</option>
          </Select>
          <Select value={kawach} onChange={(e) => reset(setKawach)(e.target.value)} className="max-w-44" aria-label="Kawach status">
            <option value="all">Any Kawach</option><option value="active">Kawach active</option><option value="in_progress">Kawach in progress</option>
            <option value="expired">Kawach expired</option><option value="none">Not enrolled</option>
          </Select>
          <Select value={region} onChange={(e) => reset(setRegion)(e.target.value)} className="max-w-36" aria-label="Region">
            <option value="">All regions</option>{DEALER_REGIONS.map((r) => <option key={r}>{r}</option>)}
          </Select>
          {data && <span className="ml-auto self-center text-xs text-slate-500">{formatNum(data.total)} painters</span>}
        </div>
        {!data ? <Spinner /> : data.painters.length === 0 ? <Empty>No painters match these filters.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Painter</th><th className={th}>KYC</th><th className={th}>Mapped dealer</th><th className={th}>Territory</th>
                  <th className={`${th} text-right`}>Points wallet</th><th className={`${th} text-right`}>Litres this month</th>
                  <th className={th}>Suraksha Kawach</th><th className={th}>Account</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.painters.map((p) => (
                  <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(p.id)}>
                    <td className={`${td} min-w-52`}>
                      <div className="flex items-center gap-2.5">
                        <Avatar name={p.name} />
                        <div><button className="font-medium text-navy hover:underline">{p.name}</button><div className="font-mono text-xs text-slate-500">{p.phone}</div></div>
                      </div>
                    </td>
                    <td className={td}><Badge tone={statusTone(p.kycStatus)}>{p.kycStatus}</Badge>{p.kycDocType && <div className="mt-0.5 text-[11px] text-slate-500">{p.kycDocType}</div>}</td>
                    <td className={`${td} min-w-44`}><div className="text-sm">{p.dealerName ?? '—'}</div><div className="font-mono text-[11px] text-slate-500">{p.dealerCode}</div></td>
                    <td className={`${td} text-xs`}>{p.city}<div className="text-slate-500">{p.region}</div></td>
                    <td className={`${td} text-right font-mono`}>{formatNum(p.rewardPoints)}</td>
                    <td className={`${td} text-right font-mono`}>{formatNum(Math.round(p.monthlyLitres))} L<div className="text-[11px] text-slate-500">{p.monthlyScans} scans</div></td>
                    <td className={td}>
                      <Badge tone={kawachTone(p.kawachStatus)}>{kawachLabel(p.kawachStatus)}</Badge>
                      {p.kawachStatus === 'active' && p.kawachExpiry && <div className="mt-0.5 text-[11px] text-slate-500">till {formatDate(p.kawachExpiry)}</div>}
                    </td>
                    <td className={td}><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3 text-xs">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Prev</Button>
            <span className="text-slate-500">Page {page} of {pages}</span>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next →</Button>
          </div>
        )}
      </Card>

      {openId && <PainterDetail id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
      {enrolling && <PainterForm painter={null} onClose={() => setEnrolling(false)} onSaved={(id) => { setEnrolling(false); load(); setOpenId(id); }} />}
    </>
  );
}
