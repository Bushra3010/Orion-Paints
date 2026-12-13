'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCan, useStaff } from '@/components/session';
import { Alert, Badge, Button, Card, Empty, Input, Kpi, PageHeader, Spinner, statusTone, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatINR } from '@/lib/format';

type Stage = 'overdue' | 'due' | 'upcoming';
interface Settings { autoEnabled: boolean; daysBefore: number; repeatDays: number; smsEnabled: boolean; lastRunAt: string | null }
interface Row {
  dealerId: string; dealerName: string; dealerCode: string; city: string; status: string; creditDays: number; salesmanName: string | null;
  totalDue: number; overdueAmount: number; overdueBills: number; maxOverdueDays: number; dueSoonAmount: number; nextDueDate: string | null; stage: Stage | null;
  bills: { id: string; billNo: string; billDate: string; dueDate: string; due: number; overdueDays: number }[];
  lastReminder: { at: string; kind: string; stage: string; channels: string[] } | null;
  followUp: { id: string; status: string; updatedAt: string; lastNote: string | null } | null;
}
interface Response {
  settings: Settings;
  totals: { dealers: number; outstanding: number; overdue: number; overdueDealers: number; dueSoon: number; openFollowUps: number };
  dealers: Row[];
  history: { id: string; dealerName: string; dealerCode: string; kind: string; stage: string; channels: string[]; amountDue: number; message: string; createdAt: string; sentByName: string | null }[];
}
const STAGE_LABEL: Record<Stage, string> = { overdue: 'Overdue', due: 'Due today', upcoming: 'Due soon' };
const CHANNEL: Record<string, string> = { app: 'App', sms: 'SMS', salesman: 'Salesman' };

/** Pending dues by dealer against the credit days (60 by default), with automatic and manual payment reminders. */
export default function PaymentRemindersPage() {
  const can = useCan();
  const staff = useStaff();
  const isSalesman = Boolean(staff?.is_salesman);
  const [stage, setStage] = useState<'all' | Stage | 'later'>('overdue');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ stage });
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<Response>(`/admin/payment-reminders?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [stage, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function send(r: Row) {
    setSending(r.dealerId);
    try {
      const res = await api<{ reminder: { channels: string[] } }>('/admin/payment-reminders/send', { method: 'POST', body: { dealerId: r.dealerId } });
      toast(`Reminder sent to ${r.dealerName} · ${res.reminder.channels.map((c) => CHANNEL[c] ?? c).join(' + ')}`);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setSending(null);
    }
  }

  const canSend = isSalesman || can('dealers', 'edit');
  const t = data?.totals;

  return (
    <>
      <PageHeader title="Payment Reminders" subtitle={`Bills fall due after each dealer's credit days (60 by default). Reminders go to the dealer app${data?.settings.smsEnabled ? ' and SMS' : ''} and to the dealer's salesman.`} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {t && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Outstanding" value={formatINR(t.outstanding, true)} sub={`${t.dealers} dealer${t.dealers === 1 ? '' : 's'} with dues`} icon="rupee" />
          <Kpi label="Overdue" value={formatINR(t.overdue, true)} sub={`${t.overdueDealers} dealer${t.overdueDealers === 1 ? '' : 's'} past credit days`} icon="alert" tone="bad" />
          <Kpi label={`Due in ${data.settings.daysBefore} days`} value={formatINR(t.dueSoon, true)} icon="coins" tone="mango" />
          <Kpi label="Open follow-ups" value={String(t.openFollowUps)} sub={<Link href="/tasks?status=open" className="underline">Salesman tasks</Link>} icon="list" tone="black" />
        </div>
      )}
      {data && !isSalesman && <SettingsCard settings={data.settings} onChanged={load} />}

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={stage} onChange={setStage} tabs={[
            { value: 'overdue', label: 'Overdue' }, { value: 'due', label: 'Due today' }, { value: 'upcoming', label: 'Due soon' },
            { value: 'later', label: 'Not yet due' }, { value: 'all', label: 'All dues' },
          ]} />
        </div>
        <div className="flex gap-2 p-3">
          <Input placeholder="Dealer, code, city or salesman…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" aria-label="Search dealers" />
        </div>
        {!data ? <Spinner /> : data.dealers.length === 0 ? <Empty>Nothing here — no dealer in this group has dues.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Dealer</th>{!isSalesman && <th className={th}>Salesman</th>}<th className={`${th} text-right`}>Outstanding</th>
                  <th className={`${th} text-right`}>Overdue</th><th className={th}>Next due</th><th className={th}>Last reminder</th><th className={th}>Follow-up</th>
                  <th className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.dealers.map((r) => (
                  <Fragment key={r.dealerId}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === r.dealerId ? null : r.dealerId)}>
                      <td className={`${td} min-w-48`}>
                        <div className="font-medium text-navy">{r.dealerName}</div>
                        <div className="font-mono text-xs text-slate-500">{r.dealerCode} · {r.city} · {r.creditDays} d credit</div>
                      </td>
                      {!isSalesman && <td className={`${td} text-sm`}>{r.salesmanName ?? <span className="text-slate-400">Unassigned</span>}</td>}
                      <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatINR(r.totalDue, true)}</td>
                      <td className={`${td} whitespace-nowrap text-right`}>
                        {r.overdueAmount > 0 ? <><div className="font-mono font-semibold text-bad">{formatINR(r.overdueAmount, true)}</div><div className="text-[11px] text-slate-500">{r.overdueBills} bill{r.overdueBills === 1 ? '' : 's'} · up to {r.maxOverdueDays} d</div></> : '—'}
                      </td>
                      <td className={`${td} whitespace-nowrap text-xs`}>{r.nextDueDate ? formatDate(r.nextDueDate) : '—'}{r.stage && <div><Badge tone={statusTone(r.stage)}>{STAGE_LABEL[r.stage]}</Badge></div>}</td>
                      <td className={`${td} whitespace-nowrap text-xs`}>
                        {r.lastReminder ? <><div>{formatDateTime(r.lastReminder.at)}</div><div className="text-slate-500">{r.lastReminder.kind} · {r.lastReminder.channels.map((c) => CHANNEL[c] ?? c).join(', ')}</div></> : <span className="text-slate-400">Never</span>}
                      </td>
                      <td className={`${td} max-w-56 text-xs`}>
                        {r.followUp ? <Link href={`/tasks?open=${r.followUp.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                          <Badge tone={statusTone(r.followUp.status)}>{r.followUp.status.replace('_', ' ')}</Badge>
                          {r.followUp.lastNote && <div className="mt-0.5 line-clamp-2 text-slate-600">{r.followUp.lastNote}</div>}
                        </Link> : <span className="text-slate-400">—</span>}
                      </td>
                      <td className={`${td} whitespace-nowrap text-right`} onClick={(e) => e.stopPropagation()}>
                        {canSend && <Button size="sm" disabled={sending === r.dealerId} onClick={() => send(r)}>{sending === r.dealerId ? 'Sending…' : 'Send reminder'}</Button>}
                      </td>
                    </tr>
                    {open === r.dealerId && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={isSalesman ? 7 : 8} className="px-3 pb-3 pt-1">
                          <table className="w-full rounded-md bg-white text-xs ring-1 ring-slate-200">
                            <thead className="bg-slate-50"><tr><th className={th}>Bill</th><th className={th}>Bill date</th><th className={th}>Due date</th><th className={`${th} text-right`}>Due</th><th className={th}>Status</th></tr></thead>
                            <tbody className="divide-y divide-slate-100">
                              {r.bills.map((b) => (
                                <tr key={b.id}>
                                  <td className={`${td} font-mono font-semibold`}>{b.billNo}</td><td className={td}>{formatDate(b.billDate)}</td><td className={td}>{formatDate(b.dueDate)}</td>
                                  <td className={`${td} text-right font-mono`}>{formatINR(b.due)}</td>
                                  <td className={td}>{b.overdueDays > 0 ? <Badge tone="bad">{`${b.overdueDays} d overdue`}</Badge> : b.overdueDays === 0 ? <Badge tone="warn">due today</Badge> : <Badge tone="neutral">{`in ${-b.overdueDays} d`}</Badge>}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {data && data.history.length > 0 && (
        <Card title="Recent reminders" className="mt-4">
          <ul className="divide-y divide-slate-100">
            {data.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div><span className="font-medium text-navy">{h.dealerName}</span> <span className="font-mono text-xs text-slate-500">{h.dealerCode}</span> <Badge tone={statusTone(h.stage)}>{h.stage}</Badge></div>
                  <div className="text-xs text-slate-600">{h.message}</div>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <div>{formatDateTime(h.createdAt)}</div>
                  <div>{h.kind === 'auto' ? 'Automatic' : `By ${h.sentByName ?? '—'}`} · {h.channels.map((c) => CHANNEL[c] ?? c).join(', ')}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-3 text-xs text-slate-500">Reminders stop on their own once a dealer’s bills are paid. WhatsApp can be added once a WhatsApp Business API provider is chosen; SMS needs the DLT-approved template on the live SMS provider.</p>
    </>
  );
}

function SettingsCard({ settings, onChanged }: { settings: Settings; onChanged: () => void }) {
  const can = useCan();
  const [f, setF] = useState(settings);
  const [busy, setBusy] = useState(false);
  const dirty = (['autoEnabled', 'daysBefore', 'repeatDays', 'smsEnabled'] as const).some((k) => f[k] !== settings[k]);

  async function save() {
    setBusy(true);
    try {
      await api('/admin/payment-reminders/settings', { method: 'PUT', body: { autoEnabled: f.autoEnabled, daysBefore: f.daysBefore, repeatDays: f.repeatDays, smsEnabled: f.smsEnabled } });
      toast('Reminder settings saved');
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  async function runNow() {
    setBusy(true);
    try {
      const r = await api<{ sent: number; followUpsOpened: number; followUpsClosed: number }>('/admin/payment-reminders/run', { method: 'POST' });
      toast(`Sent ${r.sent} reminder${r.sent === 1 ? '' : 's'} · ${r.followUpsOpened} follow-ups opened · ${r.followUpsClosed} closed`);
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  const canSet = can('dealers', 'approve');
  const num = '!h-8 !w-16 text-right font-mono text-xs';

  return (
    <Card title="Automatic reminders" className="mb-4" action={can('dealers', 'edit') && <Button size="sm" disabled={busy} onClick={runNow}>Run now</Button>}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" disabled={!canSet} checked={f.autoEnabled} onChange={(e) => setF({ ...f, autoEnabled: e.target.checked })} className="h-4 w-4 accent-amber-brand" /> Send automatically every day</label>
        <label className="flex items-center gap-2 whitespace-nowrap">First reminder <Input type="number" min={0} max={30} disabled={!canSet} value={f.daysBefore} onChange={(e) => setF({ ...f, daysBefore: Number(e.target.value) })} className={num} /> days before due</label>
        <label className="flex items-center gap-2 whitespace-nowrap">Repeat every <Input type="number" min={1} max={30} disabled={!canSet} value={f.repeatDays} onChange={(e) => setF({ ...f, repeatDays: Number(e.target.value) })} className={num} /> days while unpaid</label>
        <label className="flex items-center gap-2"><input type="checkbox" disabled={!canSet} checked={f.smsEnabled} onChange={(e) => setF({ ...f, smsEnabled: e.target.checked })} className="h-4 w-4 accent-amber-brand" /> Also SMS the dealer</label>
        {canSet && dirty && <Button size="sm" variant="primary" disabled={busy} onClick={save}>Save</Button>}
        <span className="ml-auto text-xs text-slate-500">Last run {settings.lastRunAt ? formatDateTime(settings.lastRunAt) : 'never'}</span>
      </div>
    </Card>
  );
}
