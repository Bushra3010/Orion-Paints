'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Card, ConfirmDialog, downloadPost, Empty, Input, Kpi, PageHeader, Select, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatINR, formatNum, monthName } from '@/lib/format';
import type { CnBulkResult, CnSettings, CreditNote } from '@/lib/types';
import { CnDetail, PostedBadge } from './CnDetail';
import { PostingControl } from './PostingControl';

interface MonthOpt { month: string; label: string; open: boolean }
interface ListResponse {
  creditNotes: CreditNote[];
  summary: { count: number; totalScans: number; validScans: number; rejectedScans: number; totalCash: number; cnAmount: number; approvedAmount: number; pendingAmount: number };
  approvalLimit: number;
  settings: CnSettings;
  today: string;
}
const STATUSES = ['draft', 'under_verification', 'approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'disputed', 'closed'];
type Preset = 'today' | 'yesterday' | 'last7' | 'thisMonth' | 'custom' | 'month';
const PRESETS: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'custom', label: 'Custom range' },
  { value: 'month', label: 'By month' },
];
type BulkAction = 'submit' | 'approve';
const BULK_LABEL: Record<BulkAction, string> = { submit: 'Submitted', approve: 'Approved' };

/** Today's business date in India, YYYY-MM-DD. */
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The selected period as API params (from/to or month), a human label and a file-name slug. Null while incomplete. */
function resolvePeriod(preset: Preset, today: string, custom: { from: string; to: string }, month: string | null):
  { params: Record<string, string>; label: string; includesToday: boolean } | null {
  let from = '';
  let to = '';
  if (preset === 'month') {
    if (!month) return null;
    return { params: { month }, label: monthName(month), includesToday: month === today.slice(0, 7) };
  }
  if (preset === 'today') { from = today; to = today; }
  if (preset === 'yesterday') { from = addDays(today, -1); to = from; }
  if (preset === 'last7') { from = addDays(today, -6); to = today; }
  if (preset === 'thisMonth') { from = `${today.slice(0, 7)}-01`; to = today; }
  if (preset === 'custom') {
    ({ from, to } = custom);
    if (!from || !to || from > to) return null;
  }
  return { params: { from, to }, label: from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`, includesToday: to >= today };
}

export default function CreditNotesPage() {
  const can = useCan();
  // Dates depend on "now", so they are set after mount (never during the static prerender).
  const [today, setToday] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>('last7');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [months, setMonths] = useState<MonthOpt[]>([]);
  const [month, setMonth] = useState<string | null>(null);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmTally, setConfirmTally] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<BulkAction | null>(null);
  const [bulkFailures, setBulkFailures] = useState<{ action: BulkAction; items: { id: string; label: string; reason: string }[] } | null>(null);

  useEffect(() => {
    const t = istToday();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday(t);
    setCustom({ from: addDays(t, -6), to: t });
    api<{ months: MonthOpt[] }>('/admin/credit-notes/months')
      .then((r) => { setMonths(r.months); setMonth((m) => m ?? r.months.find((x) => !x.open)?.month ?? r.months[0]?.month ?? null); })
      .catch((e) => setError(e.message));
  }, []);

  const period = useMemo(() => (today ? resolvePeriod(preset, today, custom, month) : null), [preset, today, custom, month]);
  const periodQs = period ? new URLSearchParams(period.params).toString() : '';

  const load = useCallback(async () => {
    if (!period) return;
    const q = new URLSearchParams({ ...period.params, status });
    if (search.trim()) q.set('search', search.trim());
    try {
      const r = await api<ListResponse>(`/admin/credit-notes?${q}`);
      setData(r);
      setError('');
      // Drop selections that are no longer on screen (filters changed or CNs moved on).
      setSelected((s) => new Set(r.creditNotes.filter((c) => s.has(c.id)).map((c) => c.id)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [period, status, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function exportTally() {
    if (!period) return;
    setBusy(true);
    try {
      await downloadPost('/admin/credit-notes/tally-export', period.params, `orion-tally-credit-notes-${Object.values(period.params).join('_to_')}.xml`);
      toast('Tally XML downloaded · CNs marked exported');
      setConfirmTally(false);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function runBulk(action: BulkAction) {
    const ids = [...selected];
    if (!ids.length) return;
    const names = new Map(data?.creditNotes.map((c) => [c.id, `${c.cnNumber} · ${c.dealerName}`]));
    setBulkBusy(action);
    setBulkFailures(null);
    let done = 0;
    const failed: CnBulkResult['failed'] = [];
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const r = await api<CnBulkResult>('/admin/credit-notes/bulk-actions', { method: 'POST', body: { action, ids: ids.slice(i, i + 500) } });
        done += r.done;
        failed.push(...r.failed);
      }
      const first = failed[0] ? ` — ${names.get(failed[0].id)?.split(' · ')[0] ?? 'CN'}: ${failed[0].reason}${failed.length > 1 ? ` (+${failed.length - 1} more below)` : ''}` : '';
      toast(`${BULK_LABEL[action]} ${done} credit note${done === 1 ? '' : 's'}${failed.length ? ` · ${failed.length} failed${first}` : ''}`, failed.length && !done ? 'bad' : 'ok');
      if (failed.length) setBulkFailures({ action, items: failed.map((f) => ({ id: f.id, label: names.get(f.id) ?? f.id, reason: f.reason })) });
      setSelected(new Set(failed.map((f) => f.id)));
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBulkBusy(null);
      load();
    }
  }

  const s = data?.summary;
  const rows = data?.creditNotes ?? [];
  const readyForTally = rows.filter((c) => c.status === 'approved' && c.approvedAmount > 0);
  const allSelected = rows.length > 0 && rows.every((c) => selected.has(c.id));
  const someSelected = rows.some((c) => selected.has(c.id));
  const openCount = rows.filter((c) => c.periodOpen).length;
  const postedCount = rows.filter((c) => c.postedAt).length;
  const toggle = (id: string) => setSelected((cur) => {
    const n = new Set(cur);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const settings = data?.settings ?? null;

  return (
    <>
      <PageHeader
        title="Party Credit Notes"
        subtitle="One CN per dealer per day for the coupon cash they paid painters — posted to the dealer’s party ledger once approved, or automatically when auto posting is on"
        actions={period && can('creditNotes', 'export') && (
          <>
            <a href={`/bff/api/admin/credit-notes/export-sheet?${periodQs}`} download className={buttonClass()}>Download sheet (CSV)</a>
            <Button variant="primary" disabled={!readyForTally.length} onClick={() => setConfirmTally(true)}>
              Export to Tally{readyForTally.length ? ` (${readyForTally.length})` : ''}
            </Button>
          </>
        )}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <PostingControl settings={settings} canChange={can('creditNotes', 'approve')} onChanged={load} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Period" className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.value} type="button" aria-pressed={preset === p.value} onClick={() => setPreset(p.value)}
              className={`h-8 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${preset === p.value ? 'bg-navy text-white' : 'bg-white text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50'}`}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            <label className="flex items-center gap-1.5">From
              <Input type="date" value={custom.from} max={custom.to || today || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="w-40" />
            </label>
            <label className="flex items-center gap-1.5">to
              <Input type="date" value={custom.to} min={custom.from || undefined} max={today ?? undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="w-40" />
            </label>
          </div>
        )}
        {preset === 'month' && (
          <Select value={month ?? ''} onChange={(e) => setMonth(e.target.value)} className="max-w-52" aria-label="Month">
            {months.map((m) => <option key={m.month} value={m.month}>{m.label}{m.open ? ' (in progress)' : ''}</option>)}
          </Select>
        )}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-48" aria-label="Status">
          <option value="all">Any status</option>
          {STATUSES.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
        </Select>
        <Input placeholder="Dealer name, code or CN number…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search" />
        {period && <span className="text-xs text-slate-500">Showing <strong className="text-ink">{period.label}</strong></span>}
      </div>

      {preset === 'custom' && today && !period && (
        <div className="mb-4"><Alert tone="warn">Choose a From and To date (From on or before To).</Alert></div>
      )}
      {period?.includesToday && openCount > 0 && (
        <div className="mb-4"><Alert tone="warn">{openCount} credit note{openCount === 1 ? ' is' : 's are'} for a day still in progress — counter scans keep adding to {openCount === 1 ? 'it' : 'them'}. They can be submitted{settings?.postingMode === 'auto' ? ' or auto-posted' : ''} once the day ends.</Alert></div>
      )}

      {s && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Credit notes" value={formatNum(s.count)} sub={`${formatNum(s.validScans)} valid · ${formatNum(s.rejectedScans)} rejected scans`} />
          <Kpi label="Coupon cash paid" value={formatINR(s.totalCash, true)} sub="Cash dealers paid painters" />
          <Kpi label="Awaiting approval" value={formatINR(s.pendingAmount, true)} sub="Draft + under verification" accent={s.pendingAmount > 0} />
          <Kpi label="Approved CN value" value={formatINR(s.approvedAmount, true)} sub={`${formatNum(postedCount)} posted to ledger · your limit ${formatINR(data!.approvalLimit, true)}`} />
        </div>
      )}

      {bulkFailures && (
        <div className="mb-4">
          <Alert tone="warn">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{bulkFailures.items.length} credit note{bulkFailures.items.length === 1 ? '' : 's'} could not be {bulkFailures.action === 'submit' ? 'submitted' : 'approved'} (still selected):</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                  {bulkFailures.items.slice(0, 20).map((f) => <li key={f.id}><span className="font-mono">{f.label}</span> — {f.reason}</li>)}
                  {bulkFailures.items.length > 20 && <li>…and {bulkFailures.items.length - 20} more</li>}
                </ul>
              </div>
              <button type="button" onClick={() => setBulkFailures(null)} aria-label="Dismiss" className="rounded p-1 text-amber-900/70 hover:bg-amber-100">✕</button>
            </div>
          </Alert>
        </div>
      )}

      <Card>
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm">
            <span className="text-slate-600" aria-live="polite">{selected.size ? `${selected.size} selected` : 'Select credit notes to submit or approve them together'}</span>
            <span className="ml-auto flex flex-wrap gap-2">
              {selected.size > 0 && <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>}
              {can('creditNotes', 'edit') && (
                <Button size="sm" disabled={!selected.size || bulkBusy !== null} onClick={() => runBulk('submit')}>
                  {bulkBusy === 'submit' ? 'Submitting…' : `Submit selected${selected.size ? ` (${selected.size})` : ''}`}
                </Button>
              )}
              {can('creditNotes', 'approve') && (
                <Button size="sm" variant="primary" disabled={!selected.size || bulkBusy !== null} onClick={() => runBulk('approve')}>
                  {bulkBusy === 'approve' ? 'Approving…' : `Approve selected${selected.size ? ` (${selected.size})` : ''}`}
                </Button>
              )}
            </span>
          </div>
        )}
        {!data ? <Spinner /> : rows.length === 0 ? <Empty>No credit notes for this selection.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={`${th} w-8`}>
                    <input type="checkbox" aria-label="Select all credit notes shown" checked={allSelected}
                      ref={(el) => { if (el) el.indeterminate = someSelected && !allSelected; }}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((c) => c.id)))} className="h-4 w-4 accent-amber-brand" />
                  </th>
                  <th className={th}>Date</th><th className={th}>Party ledger</th><th className={`${th} text-right`}>Scans</th>
                  <th className={`${th} text-right`}>Valid / rejected</th><th className={`${th} text-right`}>Coupon cash</th>
                  <th className={`${th} text-right`}>Adj.</th><th className={`${th} text-right`}>CN amount</th><th className={th}>Posting status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className={selected.has(c.id) ? 'bg-mango/5' : ''}>
                    <td className={td}>
                      <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.cnNumber} · ${c.dealerName}`} className="h-4 w-4 accent-amber-brand" />
                    </td>
                    <td className={`${td} whitespace-nowrap text-xs`}>
                      <div className="font-medium text-ink">{c.periodLabel ?? monthName(c.month)}</div>
                      {c.periodKind === 'month' && <div className="text-[11px] text-slate-500">Monthly CN</div>}
                      {c.periodOpen && <div className="text-[11px] text-amber-700">Day in progress</div>}
                    </td>
                    <td className={`${td} min-w-56`}>
                      <div className="font-medium">{c.dealerName}</div>
                      <div className="font-mono text-xs text-slate-500">{c.dealerCode} · {c.cnNumber}</div>
                    </td>
                    <td className={`${td} text-right font-mono`}>{formatNum(c.totalScans)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}><span className="text-emerald-700">{c.validScans}</span> / <span className={c.rejectedScans ? 'text-bad' : ''}>{c.rejectedScans}</span></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(c.totalCash, true)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{c.adjustments ? formatINR(c.adjustments, true) : '—'}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{formatINR(c.cnAmount, true)}</td>
                    <td className={td}>
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                        <PostedBadge cn={c} />
                      </div>
                    </td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <Button size="sm" variant="ghost" onClick={() => setOpenId(c.id)}>Inspect scans</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length >= 2000 && <p className="px-3 py-2 text-xs text-slate-500">Showing the newest 2,000 credit notes — narrow the dates to see the rest.</p>}
          </div>
        )}
      </Card>

      {openId && <CnDetail id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
      <ConfirmDialog
        open={confirmTally}
        tone="primary"
        title={`Export ${readyForTally.length} credit note${readyForTally.length === 1 ? '' : 's'} to Tally?`}
        confirmLabel="Download Tally XML"
        busy={busy}
        message={<>Creates one Credit Note voucher per party per CN for <strong>{period?.label}</strong>, total <strong>{formatINR(readyForTally.reduce((a, c) => a + c.approvedAmount, 0))}</strong>. These CNs move to <em>exported to Tally</em> so they are not exported twice. Import the file in TallyPrime via Import → Vouchers.</>}
        onConfirm={exportTally}
        onClose={() => setConfirmTally(false)}
      />
    </>
  );
}

