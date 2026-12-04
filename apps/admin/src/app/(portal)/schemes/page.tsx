'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Input, Kpi, PageHeader, Spinner, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatNum } from '@/lib/format';
import { SchemeDetail } from './SchemeDetail';
import { SchemeForm } from './SchemeForm';
import { REWARD_LABEL, regionsLabel, SchemeBanner, STATE_TONE, targetLabel, type Scheme, type SchemeListItem } from './shared';

type View = 'all' | 'active' | 'upcoming' | 'draft' | 'ended';
interface ListResponse {
  schemes: SchemeListItem[];
  counts: { all: number; draft: number; active: number; upcoming: number; ended: number };
}
type Pending = { kind: 'publish' | 'close' | 'delete'; scheme: SchemeListItem } | null;

export default function SchemesPage() {
  const can = useCan();
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Scheme | 'new' | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [detailKey, setDetailKey] = useState(0);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ view });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/schemes?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [view, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function confirm() {
    if (!pending) return;
    const { kind, scheme } = pending;
    setBusy(true);
    try {
      if (kind === 'publish') {
        const r = await api<{ dealersNotified: number }>(`/admin/schemes/${scheme.id}/publish`, { method: 'POST' });
        toast(`${scheme.title} published · sent to ${formatNum(r.dealersNotified)} dealers for approval`);
      } else if (kind === 'close') {
        await api(`/admin/schemes/${scheme.id}/close`, { method: 'POST' });
        toast(`${scheme.title} closed · painters now see it as ended`);
      } else {
        await api(`/admin/schemes/${scheme.id}`, { method: 'DELETE' });
        toast(`${scheme.title} deleted`);
      }
      setPending(null);
      setDetailKey((k) => k + 1);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const c = data?.counts;
  const edit = can('schemes', 'edit');
  const approve = can('schemes', 'approve');

  return (
    <>
      <PageHeader title="Painter Schemes & Offers" subtitle="Trips, gifts and tools for painters · published to dealers, live for a dealer's painters once that dealer approves"
        actions={edit && <Button variant="primary" onClick={() => setEditing('new')}>+ New scheme</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Live now" value={c ? formatNum(c.active) : '—'} sub="Published and within dates" accent={Boolean(c?.active)} />
        <Kpi label="Upcoming" value={c ? formatNum(c.upcoming) : '—'} sub="Published, not started" />
        <Kpi label="Drafts" value={c ? formatNum(c.draft) : '—'} sub="Visible to HQ only" />
        <Kpi label="Ended" value={c ? formatNum(c.ended) : '—'} sub="Closed or past end date" />
      </div>

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={view} onChange={setView} tabs={[
            { value: 'all', label: `All (${c?.all ?? 0})` },
            { value: 'active', label: `Live (${c?.active ?? 0})` },
            { value: 'upcoming', label: `Upcoming (${c?.upcoming ?? 0})` },
            { value: 'draft', label: `Drafts (${c?.draft ?? 0})` },
            { value: 'ended', label: `Ended (${c?.ended ?? 0})` },
          ]} />
        </div>
        <div className="flex flex-wrap gap-2 p-3">
          <Input placeholder="Search schemes or rewards…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search schemes" />
        </div>
        {!data ? <Spinner /> : data.schemes.length === 0 ? (
          <Empty>{view === 'all' && !search ? 'No schemes yet. Create one to reward your painters with a trip, gift or tools.' : 'No schemes here.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Scheme</th><th className={th}>Target</th><th className={th}>Window</th><th className={th}>Eligible</th>
                  <th className={th}>Dealers</th><th className={`${th} text-right`}>Joined</th><th className={`${th} text-right`}>Reached</th>
                  <th className={th}>Status</th><th className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.schemes.map((s) => (
                  <tr key={s.id} className={s.state === 'ended' ? 'opacity-70' : ''}>
                    <td className={`${td} min-w-72`}>
                      <button className="flex items-center gap-3 text-left" onClick={() => setViewing(s.id)}>
                        <SchemeBanner scheme={s} className="h-12 w-20 shrink-0 rounded-md" />
                        <div>
                          <div className="font-medium text-navy hover:underline">{s.title}</div>
                          <div className="text-xs text-slate-500">{REWARD_LABEL[s.rewardType]} · {s.rewardDescription}</div>
                        </div>
                      </button>
                    </td>
                    <td className={`${td} whitespace-nowrap font-mono text-sm font-semibold`}>{targetLabel(s)}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{formatDate(s.startDate)}<div className="text-slate-500">to {formatDate(s.endDate)}</div></td>
                    <td className={`${td} text-xs`}>{regionsLabel(s.eligibleRegions)}{s.minKycVerified && <div className="text-slate-500">KYC verified only</div>}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>
                      {s.status === 'draft' ? <span className="text-slate-400">—</span> : (
                        <span className="font-mono">
                          <span className="text-emerald-700">{s.dealersApproved} ✓</span> · <span className="text-amber-700">{s.dealersPending} ⏳</span> · <span className="text-rose-700">{s.dealersDeclined} ✕</span>
                        </span>
                      )}
                    </td>
                    <td className={`${td} text-right font-mono`}>{formatNum(s.participants)}</td>
                    <td className={`${td} text-right font-mono`}>{formatNum(s.achievers)}</td>
                    <td className={td}><Badge tone={STATE_TONE[s.state]}>{s.state === 'active' ? 'live' : s.state}</Badge></td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setViewing(s.id)}>View</Button>
                        {edit && s.status !== 'closed' && <Button size="sm" onClick={() => setEditing(s)}>Edit</Button>}
                        {approve && s.status === 'draft' && <Button size="sm" variant="primary" onClick={() => setPending({ kind: 'publish', scheme: s })}>Publish</Button>}
                        {approve && s.status === 'published' && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setPending({ kind: 'close', scheme: s })}>Close</Button>}
                        {edit && s.status === 'draft' && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setPending({ kind: 'delete', scheme: s })}>Delete</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <SchemeForm scheme={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setDetailKey((k) => k + 1); load(); }} />
      )}
      {viewing && <SchemeDetail id={viewing} reloadKey={detailKey} onClose={() => setViewing(null)} />}
      <ConfirmDialog
        open={Boolean(pending)}
        tone={pending?.kind === 'publish' ? 'primary' : 'danger'}
        busy={busy}
        title={pending ? `${pending.kind === 'publish' ? 'Publish' : pending.kind === 'close' ? 'Close' : 'Delete'} ${pending.scheme.title}?` : ''}
        confirmLabel={pending?.kind === 'publish' ? 'Publish to dealers' : pending?.kind === 'close' ? 'Close scheme' : 'Delete draft'}
        message={pending?.kind === 'publish'
          ? `Every active dealer in ${regionsLabel(pending.scheme.eligibleRegions).toLowerCase()} gets this scheme to approve. Painters see it once their dealer approves. Target, eligibility and start date are locked after publishing.`
          : pending?.kind === 'close'
            ? 'The scheme ends now: painters see it as ended, nobody can join, and progress stops counting from this moment. This cannot be undone.'
            : 'The draft is removed permanently.'}
        onClose={() => setPending(null)}
        onConfirm={confirm}
      />
    </>
  );
}
