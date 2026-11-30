'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Card, ConfirmDialog, downloadPost, Empty, Input, Kpi, PageHeader, Select, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatINR, formatNum, monthName } from '@/lib/format';
import type { CreditNote } from '@/lib/types';
import { CnDetail } from './CnDetail';

interface MonthOpt { month: string; label: string; open: boolean }
interface ListResponse {
  creditNotes: CreditNote[];
  summary: { count: number; totalScans: number; validScans: number; rejectedScans: number; totalCash: number; cnAmount: number; approvedAmount: number; pendingAmount: number };
  approvalLimit: number;
}
const STATUSES = ['draft', 'under_verification', 'approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'disputed', 'closed'];

export default function CreditNotesPage() {
  const can = useCan();
  const [months, setMonths] = useState<MonthOpt[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmTally, setConfirmTally] = useState(false);
  const [busy, setBusy] = useState(false);

  // Default to the most recent closed month: that is the one Accounts reconciles.
  const month = picked ?? months.find((m) => !m.open)?.month ?? months[0]?.month ?? null;
  const monthInfo = months.find((m) => m.month === month);

  useEffect(() => {
    api<{ months: MonthOpt[] }>('/admin/credit-notes/months').then((r) => setMonths(r.months)).catch((e) => setError(e.message));
  }, []);

  const load = useCallback(async () => {
    if (!month) return;
    const q = new URLSearchParams({ month, status });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/credit-notes?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [month, status, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function exportTally() {
    if (!month || month === 'all') return;
    setBusy(true);
    try {
      await downloadPost('/admin/credit-notes/tally-export', { month }, `orion-tally-credit-notes-${month}.xml`);
      toast('Tally XML downloaded · CNs marked exported');
      setConfirmTally(false);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary;
  const readyForTally = data?.creditNotes.filter((c) => c.status === 'approved' && c.approvedAmount > 0) ?? [];
  const single = month && month !== 'all';

  return (
    <>
      <PageHeader
        title="Monthly Party Credit Notes"
        subtitle="Dealer coupon reimbursements: verify scans, approve, export to Tally, post on the party ledger"
        actions={single && can('creditNotes', 'export') && (
          <>
            <a href={`/bff/api/admin/credit-notes/export-sheet?month=${month}`} download className={buttonClass()}>Download sheet (CSV)</a>
            <Button variant="primary" disabled={!readyForTally.length} onClick={() => setConfirmTally(true)}>
              Export to Tally{readyForTally.length ? ` (${readyForTally.length})` : ''}
            </Button>
          </>
        )}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={month ?? ''} onChange={(e) => setPicked(e.target.value)} className="max-w-52" aria-label="Target month">
          {months.map((m) => <option key={m.month} value={m.month}>{m.label}{m.open ? ' (in progress)' : ''}</option>)}
          <option value="all">All months</option>
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-48" aria-label="Status">
          <option value="all">Any status</option>
          {STATUSES.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
        </Select>
        <Input placeholder="Dealer name, code or CN number…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search" />
      </div>

      {monthInfo?.open && (
        <div className="mb-4"><Alert tone="warn">{monthInfo.label} is still in progress — counter scans keep adding to these drafts. They can be submitted for verification after the month ends.</Alert></div>
      )}

      {s && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Parties" value={formatNum(s.count)} sub={`${formatNum(s.validScans)} valid · ${formatNum(s.rejectedScans)} rejected scans`} />
          <Kpi label="Coupon cash paid" value={formatINR(s.totalCash, true)} sub="Cash dealers paid painters" />
          <Kpi label="Awaiting approval" value={formatINR(s.pendingAmount, true)} sub="Draft + under verification" accent={s.pendingAmount > 0} />
          <Kpi label="Approved CN value" value={formatINR(s.approvedAmount, true)} sub={`Your approval limit ${formatINR(data!.approvalLimit, true)}`} />
        </div>
      )}

      <Card>
        {!data ? <Spinner /> : data.creditNotes.length === 0 ? <Empty>No credit notes for this selection.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Party ledger</th><th className={th}>Month</th><th className={`${th} text-right`}>Scans</th>
                  <th className={`${th} text-right`}>Valid / rejected</th><th className={`${th} text-right`}>Coupon cash</th>
                  <th className={`${th} text-right`}>Adj.</th><th className={`${th} text-right`}>CN amount</th><th className={th}>Posting status</th><th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.creditNotes.map((c) => (
                  <tr key={c.id}>
                    <td className={`${td} min-w-56`}>
                      <div className="font-medium">{c.dealerName}</div>
                      <div className="font-mono text-xs text-slate-500">{c.dealerCode} · {c.cnNumber}</div>
                    </td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{monthName(c.month)}</td>
                    <td className={`${td} text-right font-mono`}>{formatNum(c.totalScans)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}><span className="text-emerald-700">{c.validScans}</span> / <span className={c.rejectedScans ? 'text-bad' : ''}>{c.rejectedScans}</span></td>
                    <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(c.totalCash, true)}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono text-xs`}>{c.adjustments ? formatINR(c.adjustments, true) : '—'}</td>
                    <td className={`${td} whitespace-nowrap text-right font-mono font-semibold`}>{formatINR(c.cnAmount, true)}</td>
                    <td className={td}><Badge tone={statusTone(c.status)}>{c.status}</Badge></td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      <Button size="sm" variant="ghost" onClick={() => setOpenId(c.id)}>Inspect scans</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
        message={<>Creates one Credit Note voucher per party for <strong>{month && month !== 'all' ? monthName(month) : ''}</strong>, total <strong>{formatINR(readyForTally.reduce((a, c) => a + c.approvedAmount, 0))}</strong>. These CNs move to <em>exported to Tally</em> so they are not exported twice. Import the file in TallyPrime via Import → Vouchers.</>}
        onConfirm={exportTally}
        onClose={() => setConfirmTally(false)}
      />
    </>
  );
}
