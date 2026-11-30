'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Card, Empty, Input, Kpi, PageHeader, Select, Spinner, Tabs, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatNum } from '@/lib/format';
import { AlertDetail } from './AlertDetail';
import { ALERT_LABEL, severityTone, type FraudAlert } from './shared';

type Status = 'investigating' | 'resolved' | 'dismissed' | 'all';
interface ListResponse {
  alerts: FraudAlert[]; total: number; types: string[];
  summary: { type: string; status: string; n: number; high: number; latest: string }[];
}

export default function FraudPage() {
  const [status, setStatus] = useState<Status>('investigating');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ status });
    if (type) q.set('type', type);
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/fraud-alerts?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [status, type, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const open = (t?: string) => data?.summary.filter((s) => s.status === 'investigating' && (!t || s.type === t)).reduce((a, s) => a + s.n, 0) ?? 0;
  const high = data?.summary.filter((s) => s.status === 'investigating').reduce((a, s) => a + s.high, 0) ?? 0;
  const count = (st: string) => data?.summary.filter((s) => s.status === st).reduce((a, s) => a + s.n, 0) ?? 0;

  return (
    <>
      <PageHeader title="Fraud & Risk Center" subtitle="Automated alerts from the counter scanner · investigate, resolve, or block a QR, batch, dealer or painter" />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Open alerts" value={formatNum(open())} sub={`${formatNum(high)} high severity (80+)`} accent={high > 0} />
        {(['duplicate_attempt', 'velocity_spike', 'geo_mismatch', 'blocked_batch'] as const).map((t) => (
          <button key={t} onClick={() => { setType(type === t ? '' : t); setStatus('investigating'); }} className="text-left">
            <Kpi label={ALERT_LABEL[t]} value={formatNum(open(t))} sub={type === t ? 'Filtered ✓' : 'Open · click to filter'} accent={type === t} />
          </button>
        ))}
      </div>

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={status} onChange={setStatus} tabs={[
            { value: 'investigating', label: `Open (${count('investigating')})` },
            { value: 'resolved', label: `Resolved (${count('resolved')})` },
            { value: 'dismissed', label: `Dismissed (${count('dismissed')})` },
            { value: 'all', label: 'All' },
          ]} />
        </div>
        <div className="flex flex-wrap gap-2 p-3">
          <Input placeholder="Serial, dealer, painter or mobile…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" aria-label="Search alerts" />
          <Select value={type} onChange={(e) => setType(e.target.value)} className="max-w-56" aria-label="Alert type">
            <option value="">All alert types</option>
            {(data?.types ?? []).map((t) => <option key={t} value={t}>{ALERT_LABEL[t] ?? t}</option>)}
          </Select>
          {data && <span className="ml-auto self-center text-xs text-slate-500">{formatNum(data.total)} alerts</span>}
        </div>
        {!data ? <Spinner /> : data.alerts.length === 0 ? <Empty>{status === 'investigating' ? 'No open alerts. The counter network looks clean.' : 'Nothing here.'}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr><th className={th}>Severity</th><th className={th}>Alert</th><th className={th}>Target</th><th className={th}>Dealer</th><th className={th}>Painter</th><th className={th}>Raised</th><th className={th}>Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.alerts.map((a) => (
                  <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(a.id)}>
                    <td className={td}><Badge tone={severityTone(a.severity)}>{String(a.severity)}</Badge></td>
                    <td className={`${td} min-w-64`}>
                      <button className="font-semibold text-navy hover:underline">{ALERT_LABEL[a.type] ?? a.type}</button>
                      <div className="line-clamp-2 text-xs text-slate-500">{a.details}</div>
                    </td>
                    <td className={`${td} font-mono text-xs`}>{a.targetEntity}</td>
                    <td className={`${td} text-xs`}>{a.dealerName ?? '—'}<div className="font-mono text-slate-500">{a.dealerCode}{a.dealerStatus && a.dealerStatus !== 'active' ? ` · ${a.dealerStatus}` : ''}</div></td>
                    <td className={`${td} text-xs`}>{a.painterName ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(a.createdAt)}</td>
                    <td className={td}><Badge tone={a.status === 'investigating' ? 'warn' : a.resolution === 'blocked' ? 'bad' : 'neutral'}>{a.resolution ?? a.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {openId && <AlertDetail id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </>
  );
}
