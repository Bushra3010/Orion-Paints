'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Card, Empty, Input, Kpi, PageHeader, Spinner, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatINR, formatNum } from '@/lib/format';

interface Entry {
  id: string; createdAt: string; amount: number; mode: string; modeLabel: string; collected: boolean; reference: string | null; description: string;
  dealerId: string; dealerCode: string; dealerName: string; dealerCity: string; dealerRegion: string; recordedBy: string | null;
}
interface DealerRow { dealerId: string; dealerCode: string; dealerName: string; dealerCity: string; dealerRegion: string; collected: number; adjusted: number; receipts: number; modes: string[] }
interface Day { date: string; collected: number; adjusted: number; receipts: number; dealers: number }
interface Data {
  date: string; today: string; region: string | null;
  totals: { collected: number; adjusted: number; receipts: number; dealers: number };
  byMode: { mode: string; label: string; collected: boolean; amount: number; receipts: number }[];
  byDealer: DealerRow[]; entries: Entry[]; trend: Day[];
}

const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

/** Daily payment collection: what each dealer paid today (or any past day), the day's total, and a 30-day trend. */
export default function CollectionsPage() {
  const [date, setDate] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api<Data>(`/admin/collections${date ? `?date=${date}` : ''}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [date]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const day = data?.date ?? date;
  const isToday = data && data.date === data.today;

  return (
    <>
      <PageHeader title="Daily Payment Collection"
        subtitle="Money received from dealers (UPI / bank transfer and cash) day by day — dealer-wise, with the day's total. CN, rebate and CD entries are shown separately as adjustments."
        actions={
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-600">Date</span>
            <Input type="date" value={day} max={data?.today} onChange={(e) => setDate(e.target.value)} className="w-40" aria-label="Collection date" />
          </label>
        } />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!data ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label={isToday ? "Today's collection" : `Collection · ${formatDate(data.date)}`} value={formatINR(data.totals.collected)} icon="rupee" accent
              sub={`${formatNum(data.totals.receipts)} receipts`} />
            <Kpi label="Dealers who paid" value={formatNum(data.totals.dealers)} icon="store" />
            {data.byMode.filter((m) => m.collected).map((m) => (
              <Kpi key={m.mode} label={m.label} value={formatINR(m.amount)} icon="coins" sub={`${formatNum(m.receipts)} receipts`} />
            ))}
          </div>
          {data.totals.adjusted > 0 && (
            <p className="text-sm text-slate-600">
              Adjustments the same day (not cash in hand): <b>{formatINR(data.totals.adjusted)}</b>{' '}
              ({data.byMode.filter((m) => !m.collected && m.amount > 0).map((m) => `${m.label} ${formatINR(m.amount)}`).join(' · ')})
            </p>
          )}

          <Card title="Last 30 days">
            <CollectionChart days={data.trend} selected={data.date} onPick={setDate} />
          </Card>

          <Card title={`Dealer-wise · ${formatDate(data.date)}`}>
            {data.byDealer.length === 0 ? <Empty>No payments recorded on this day.</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-slate-50"><tr>
                    <th className={th}>Dealer</th><th className={th}>Region</th><th className={th}>Modes</th>
                    <th className={`${th} text-right`}>Receipts</th><th className={`${th} text-right`}>Adjustments</th><th className={`${th} text-right`}>Collected</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.byDealer.map((d) => (
                      <tr key={d.dealerId}>
                        <td className={td}><div className="font-medium">{d.dealerName}</div><div className="font-mono text-xs text-slate-500">{d.dealerCode} · {d.dealerCity}</div></td>
                        <td className={`${td} text-sm`}>{d.dealerRegion}</td>
                        <td className={td}><div className="flex flex-wrap gap-1">{d.modes.map((m) => <Badge key={m} tone="neutral">{m}</Badge>)}</div></td>
                        <td className={`${td} text-right font-mono`}>{d.receipts}</td>
                        <td className={`${td} text-right font-mono text-slate-500`}>{d.adjusted ? formatINR(d.adjusted) : '—'}</td>
                        <td className={`${td} text-right font-mono font-semibold`}>{d.collected ? formatINR(d.collected) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-semibold">
                    <td className={td} colSpan={4}>Total</td>
                    <td className={`${td} text-right font-mono text-slate-500`}>{formatINR(data.totals.adjusted)}</td>
                    <td className={`${td} text-right font-mono`}>{formatINR(data.totals.collected)}</td>
                  </tr></tfoot>
                </table>
              </div>
            )}
          </Card>

          {data.entries.length > 0 && (
            <Card title="All entries of the day">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50"><tr><th className={th}>Time</th><th className={th}>Dealer</th><th className={th}>Mode</th><th className={th}>Reference</th><th className={th}>Recorded by</th><th className={`${th} text-right`}>Amount</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.entries.map((e) => (
                      <tr key={e.id}>
                        <td className={`${td} whitespace-nowrap text-xs`}>{formatDateTime(e.createdAt)}</td>
                        <td className={td}>{e.dealerName} <span className="font-mono text-xs text-slate-500">{e.dealerCode}</span></td>
                        <td className={td}><Badge tone={e.collected ? 'ok' : 'neutral'}>{e.modeLabel}</Badge></td>
                        <td className={`${td} font-mono text-xs`}>{e.reference ?? '—'}</td>
                        <td className={`${td} text-xs text-slate-500`}>{e.recordedBy ?? '—'}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(e.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

/** One column per day (collected money); click a day to open it. Hover shows the figures; a table view is available. */
function CollectionChart({ days, selected, onPick }: { days: Day[]; selected: string; onPick: (d: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(...days.map((d) => d.collected), 1);
  const H = 180;
  const total = days.reduce((s, d) => s + d.collected, 0);
  const h = hover !== null ? days[hover] : null;
  return (
    <div className="p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>30-day collection <b className="font-mono text-navy">{formatINR(total, true)}</b> · avg <b className="font-mono">{formatINR(total / days.length, true)}</b> a day</span>
        <button className="font-semibold text-orange-ink hover:underline" onClick={() => setTable((v) => !v)}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>
      {table ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Date</th><th className={`${th} text-right`}>Dealers</th><th className={`${th} text-right`}>Receipts</th><th className={`${th} text-right`}>Collected</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {[...days].reverse().map((d) => (
                <tr key={d.date} className="cursor-pointer hover:bg-slate-50" onClick={() => onPick(d.date)}>
                  <td className={td}>{formatDate(d.date)}</td><td className={`${td} text-right font-mono`}>{d.dealers}</td>
                  <td className={`${td} text-right font-mono`}>{d.receipts}</td><td className={`${td} text-right font-mono`}>{formatINR(d.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <div className="flex items-end gap-[3px]" style={{ height: H }} role="img" aria-label="Daily collection, last 30 days">
            {days.map((d, i) => (
              <button key={d.date} onClick={() => onPick(d.date)} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)}
                aria-label={`${formatDate(d.date)}: ${formatINR(d.collected)}`}
                className="group flex h-full flex-1 items-end">
                <span className={`block w-full rounded-t-sm transition-colors ${d.date === selected ? 'bg-amber-brand' : 'bg-navy/80 group-hover:bg-mango'}`}
                  style={{ height: `${Math.max(d.collected ? 3 : 1, (d.collected / max) * 100)}%` }} />
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate-500"><span>{shortDay(days[0].date)}</span><span>{shortDay(days.at(-1)!.date)}</span></div>
          {h && (
            <div className="pointer-events-none absolute top-0 rounded-md bg-navy px-2 py-1 text-xs text-white shadow"
              style={{ left: `min(calc(${(hover! / days.length) * 100}% ), calc(100% - 10rem))` }}>
              <div className="font-semibold">{formatDate(h.date)}</div>
              <div className="font-mono text-mango">{formatINR(h.collected)}</div>
              <div className="text-slate-300">{h.dealers} dealers · {h.receipts} receipts</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
