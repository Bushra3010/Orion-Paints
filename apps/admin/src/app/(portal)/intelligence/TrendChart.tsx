'use client';

import { useState } from 'react';
import { formatNum, monthName } from '@/lib/format';

type Row = { month: string; orderedLitres: number; scannedLitres: number; scans: number };

// Validated categorical slots 1–2 (CVD ΔE 24.7, all checks pass on the light surface).
const SERIES = [
  { key: 'orderedLitres' as const, label: 'Dispatched to dealers', color: '#2a78d6' },
  { key: 'scannedLitres' as const, label: 'Scanned by painters', color: '#eb6834' },
];

const nice = (v: number) => {
  if (v <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v)!;
};

/** Grouped columns on one litre axis, legend above, hover tooltip per month, and a table view. */
export function TrendChart({ rows }: { rows: Row[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = nice(Math.max(...rows.flatMap((r) => [r.orderedLitres, r.scannedLitres]), 0));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const H = 220;

  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-4 text-xs text-slate-600" aria-label="Legend">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</li>
          ))}
        </ul>
        <button className="text-xs font-semibold text-amber-brand hover:underline" onClick={() => setTable((v) => !v)}>{table ? 'Show chart' : 'Show as table'}</button>
      </div>

      {table ? (
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr><th className="px-3 py-2 text-left">Month</th>{SERIES.map((s) => <th key={s.key} className="px-3 py-2 text-right">{s.label}</th>)}<th className="px-3 py-2 text-right">Scans</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.month}><td className="px-3 py-1.5">{monthName(r.month)}</td>{SERIES.map((s) => <td key={s.key} className="px-3 py-1.5 text-right font-mono">{formatNum(Math.round(r[s.key]))} L</td>)}<td className="px-3 py-1.5 text-right font-mono">{formatNum(r.scans)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative flex" role="img" aria-label="Litres per month: dispatched to dealers and scanned by painters">
          <div className="relative w-14 shrink-0" style={{ height: H }}>
            {ticks.map((v) => (
              <span key={v} className="absolute right-2 -translate-y-1/2 font-mono text-[10px] text-slate-400" style={{ top: H - (v / max) * H }}>{formatNum(v)}</span>
            ))}
          </div>
          <div className="relative flex-1" style={{ height: H }} onMouseLeave={() => setHover(null)}>
            {ticks.map((v) => <div key={v} className="absolute inset-x-0 border-t border-slate-100" style={{ top: H - (v / max) * H }} />)}
            <div className="absolute inset-0 flex items-end gap-1">
              {rows.map((r, i) => (
                <div key={r.month} className={`relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t ${hover === i ? 'bg-slate-50' : ''}`}
                  onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}
                  aria-label={`${monthName(r.month)}: ${SERIES.map((s) => `${s.label} ${formatNum(Math.round(r[s.key]))} litres`).join(', ')}`}>
                  {SERIES.map((s) => (
                    <div key={s.key} className="w-full max-w-5 rounded-t-[4px]" style={{ height: `${(r[s.key] / max) * 100}%`, background: s.color, minHeight: r[s.key] > 0 ? 2 : 0 }} />
                  ))}
                </div>
              ))}
            </div>
            {hover !== null && rows[hover] && (
              <div className="pointer-events-none absolute z-10 rounded-md bg-navy px-3 py-2 text-xs text-white shadow-lg"
                style={{ left: `${((hover + 0.5) / rows.length) * 100}%`, top: 4, transform: `translateX(${hover > rows.length / 2 ? '-105%' : '5%'})` }}>
                <div className="mb-1 font-semibold">{monthName(rows[hover].month)}</div>
                {SERIES.map((s) => (
                  <div key={s.key} className="flex items-center gap-1.5 whitespace-nowrap"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}: <b className="font-mono">{formatNum(Math.round(rows[hover][s.key]))} L</b></div>
                ))}
                <div className="mt-0.5 text-white/70">{formatNum(rows[hover].scans)} scans</div>
              </div>
            )}
          </div>
        </div>
      )}
      {!table && (
        <div className="ml-14 mt-1 flex gap-1">
          {rows.map((r) => <span key={r.month} className="flex-1 text-center text-[10px] text-slate-500">{monthName(r.month).split(' ')[0].slice(0, 3)}</span>)}
        </div>
      )}
    </div>
  );
}
