'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Card, Empty, Input, Kpi, Modal, PageHeader, Select, Spinner, Tabs, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatNum } from '@/lib/format';

interface Entry { id: string; createdAt: string; actorRole: string; actorId: string; actorName: string; action: string; entityType: string; entityId: string | null; metadata: unknown; ip: string | null }
interface AuditResponse { entries: Entry[]; total: number; page: number; pageSize: number; areas: string[] }
interface BackupRun { id: string; startedAt: string; finishedAt: string; fileName: string; sizeBytes: number | null; status: string; verified: boolean; tableCounts: Record<string, number> | null; message: string | null; host: string | null }
interface Backups { runs: BackupRun[]; lastVerified: BackupRun | null; healthy: boolean; hoursSinceLastVerified: number | null }

const bytes = (n: number | null) => (n == null ? '—' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export default function AuditPage() {
  const [tab, setTab] = useState<'log' | 'backups'>('log');
  return (
    <>
      <PageHeader title="Audit Log & Backups" subtitle="Append-only record of every sign-in, approval, block, export and money movement · nightly database backups" />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'log', label: 'Audit log' }, { value: 'backups', label: 'Database backups' }]} /></div>
      {tab === 'log' ? <AuditLog /> : <BackupStatus />}
    </>
  );
}

function AuditLog() {
  const can = useCan();
  const [f, setF] = useState({ actor: '', actorRole: '', action: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Entry | null>(null);

  const query = useCallback(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: '100' });
    for (const [k, v] of Object.entries(f)) if (v.trim()) q.set(k, v.trim());
    return q;
  }, [f, page]);
  useEffect(() => {
    const t = setTimeout(() => {
      api<AuditResponse>(`/admin/audit-logs?${query()}`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [query]);
  const set = (k: keyof typeof f) => (v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const exportQ = new URLSearchParams(Object.entries(f).filter(([, v]) => v.trim()));

  return (
    <>
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="flex flex-wrap items-end gap-2 p-3">
          <Input placeholder="Who (name, email, dealer code, phone)…" value={f.actor} onChange={(e) => set('actor')(e.target.value)} className="max-w-64" aria-label="Actor" />
          <Select value={f.actorRole} onChange={(e) => set('actorRole')(e.target.value)} className="max-w-36" aria-label="Actor type">
            <option value="">Anyone</option><option value="admin">HQ staff</option><option value="dealer">Dealers</option><option value="painter">Painters</option>
          </Select>
          <Select value={f.action} onChange={(e) => set('action')(e.target.value)} className="max-w-44" aria-label="Area">
            <option value="">All areas</option>{data?.areas.map((a) => <option key={a} value={`${a}.`}>{a}</option>)}
          </Select>
          <label className="text-xs text-slate-500">From <Input type="date" value={f.from} onChange={(e) => set('from')(e.target.value)} className="max-w-40" /></label>
          <label className="text-xs text-slate-500">To <Input type="date" value={f.to} onChange={(e) => set('to')(e.target.value)} className="max-w-40" /></label>
          {can('audit', 'export') && <a className={buttonClass('secondary', 'md', 'ml-auto')} href={`/bff/api/admin/audit-logs/export?${exportQ}`} download>⬇ Export CSV</a>}
        </div>
        {!data ? <Spinner /> : data.entries.length === 0 ? <Empty>No entries match.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>Action</th><th className={th}>Record</th><th className={th}>IP</th><th className={th} /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.entries.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50">
                    <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(e.createdAt)}</td>
                    <td className={td}><div className="font-medium">{e.actorName}</div><Badge tone={e.actorRole === 'admin' ? 'info' : 'neutral'}>{e.actorRole === 'admin' ? 'HQ staff' : e.actorRole}</Badge></td>
                    <td className={`${td} font-mono text-xs`}>{e.action}</td>
                    <td className={`${td} text-xs`}>{e.entityType}<div className="max-w-48 truncate font-mono text-slate-500" title={e.entityId ?? ''}>{e.entityId}</div></td>
                    <td className={`${td} font-mono text-xs`}>{e.ip ?? '—'}</td>
                    <td className={`${td} text-right`}>{e.metadata ? <Button size="sm" variant="ghost" onClick={() => setOpen(e)}>Details</Button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3 text-xs">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>← Newer</Button>
            <span className="text-slate-500">Page {page} of {pages} · {formatNum(data.total)} entries</span>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Older →</Button>
          </div>
        )}
      </Card>
      <Modal open={Boolean(open)} title={open ? `${open.action} · ${formatDateTime(open.createdAt)}` : ''} onClose={() => setOpen(null)}>
        {open && <pre className="max-h-96 overflow-auto rounded-md bg-slate-50 p-3 text-xs">{JSON.stringify(open.metadata, null, 2)}</pre>}
      </Modal>
    </>
  );
}

function BackupStatus() {
  const [data, setData] = useState<Backups | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Backups>('/admin/system/backups').then(setData).catch((e) => setError(e.message)); }, []);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;
  const last = data.lastVerified;
  return (
    <div className="space-y-4">
      {!data.runs.length ? (
        <Alert tone="warn">No backup has been recorded yet. Backups run nightly at 02:00 IST on the production server once <code>deploy/crontab</code> is installed (see the README).</Alert>
      ) : data.healthy ? (
        <Alert tone="ok">Last night&apos;s backup was restored into a scratch database and verified {data.hoursSinceLastVerified} hours ago.</Alert>
      ) : (
        <Alert>No verified backup in the last 26 hours. Check <code>/var/log/orion/backup.log</code> on the server.</Alert>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Last verified backup" value={last ? formatDateTime(last.finishedAt) : '—'} sub={last?.fileName} accent={!data.healthy} />
        <Kpi label="Size" value={bytes(last?.sizeBytes ?? null)} sub="gzip SQL dump" />
        <Kpi label="Runs recorded" value={formatNum(data.runs.length)} sub={`${data.runs.filter((r) => r.status === 'failed').length} failed`} />
        <Kpi label="Server" value={last?.host ?? '—'} />
      </div>
      <Card title="Recent runs">
        {!data.runs.length ? <Empty>Nothing yet.</Empty> : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50"><tr><th className={th}>Finished</th><th className={th}>File</th><th className={th}>Size</th><th className={th}>Result</th><th className={th}>Rows checked after restore</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.runs.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(r.finishedAt)}</td>
                  <td className={`${td} font-mono text-xs`}>{r.fileName}</td>
                  <td className={`${td} font-mono text-xs`}>{bytes(r.sizeBytes)}</td>
                  <td className={td}><Badge tone={r.status === 'ok' && r.verified ? 'ok' : 'bad'}>{r.status === 'ok' && r.verified ? 'verified' : 'failed'}</Badge>{r.message && r.status !== 'ok' && <div className="mt-0.5 text-xs text-bad">{r.message}</div>}</td>
                  <td className={`${td} text-xs text-slate-600`}>{r.tableCounts ? Object.entries(r.tableCounts).map(([t, n]) => `${t} ${formatNum(n)}`).join(' · ') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
