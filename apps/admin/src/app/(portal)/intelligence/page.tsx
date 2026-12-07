'use client';

import { useEffect, useState } from 'react';
import { useStaff } from '@/components/session';
import { Alert, Badge, Card, Empty, Kpi, PageHeader, Segmented, Select, Spinner, statusTone, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatINR, formatNum, monthName } from '@/lib/format';
import { DEALER_REGIONS } from '@/lib/types';
import { TrendChart } from './TrendChart';

interface Analytics {
  months: number; region: string | null; regionLocked: boolean;
  totals: { orderedLitres: number; turnover: number; scans: number; activePainters: number };
  territory: { region: string; state: string; city: string; orderedLitres: number; orderedKg: number; turnover: number; scannedLitres: number; scans: number }[];
  trend: { month: string; orderedLitres: number; orderedKg: number; scannedLitres: number; scans: number }[];
  skus: { id: string; sku: string; name: string; category: string; packSize: string; unit: string; dealersOrdering: number; activeDealers: number; adoptionPct: number; unitsOrdered: number; volume: number; scans: number; painters: number; scansPerMonth: number }[];
  categoryGaps: { category: string; dealersMissing: number; dealers: { id: string; name: string; code: string; city: string }[] }[];
  topPainters: { id: string; name: string; phone: string; city: string; dealerName: string; litres: number; kg: number; scans: number; points: number }[];
  topDealers: { id: string; name: string; code: string; city: string; region: string; turnover: number; litres: number; kg: number }[];
  batches: { id: string; batchNumber: string; campaign: string | null; region: string; status: string; sku: string; total: number; redeemed: number; redeemedPct: number; daysLive: number; perDay: number }[];
  campaigns: { campaign: string; batches: number; codes: number; redeemed: number; cashPaid: number; pointsIssued: number; litres: number; cashPerLitre: number | null }[];
}

/** Module 10: territory consumption, SKU adoption, product-gap alerts, top performers, batch speed and campaign ROI. */
export default function IntelligencePage() {
  const me = useStaff();
  const [months, setMonths] = useState<'3' | '6' | '12'>('6');
  const [region, setRegion] = useState('');
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [openGap, setOpenGap] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams({ months });
    if (region) q.set('region', region);
    api<Analytics>(`/admin/analytics?${q}`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message));
  }, [months, region]);

  const t = data?.totals;
  const locked = data?.regionLocked;

  return (
    <>
      <PageHeader title="Market Intelligence" subtitle={`Dispatched factory orders and counter scans · last ${months} months${data?.region ? ` · ${data.region} region` : ' · All India'}`}
        actions={
          <div className="flex gap-2">
            <Select value={locked ? (me?.region ?? '') : region} disabled={locked} onChange={(e) => setRegion(e.target.value)} className="w-40" aria-label="Region">
              {locked ? <option>{me?.region}</option> : <><option value="">All India</option>{DEALER_REGIONS.map((r) => <option key={r}>{r}</option>)}</>}
            </Select>
            <Segmented label="Period" value={months} onChange={setMonths} options={[{ value: '3', label: '3 months' }, { value: '6', label: '6 months' }, { value: '12', label: '12 months' }]} />
          </div>
        } />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!data || !t ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Litres dispatched" value={`${formatNum(Math.round(t.orderedLitres))} L`} sub="Dealer purchases (Maal Khapat)" />
            <Kpi label="Factory turnover" value={formatINR(t.turnover, true)} sub="Ex-GST, dispatched orders" />
            <Kpi label="Counter scans" value={formatNum(t.scans)} sub="Valid painter redemptions" />
            <Kpi label="Active painters" value={formatNum(t.activePainters)} sub="Scanned at least once" />
          </div>

          <Card title="Litres per month — dispatched to dealers vs scanned by painters">
            <TrendChart rows={data.trend} />
          </Card>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card title="Territory consumption">
              {data.territory.length === 0 ? <Empty>No dispatched orders or scans in this period.</Empty> : (
                <div className="max-h-96 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Region · state · city</th><th className={`${th} text-right`}>Dispatched</th><th className={`${th} text-right`}>Turnover</th><th className={`${th} text-right`}>Scanned</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.territory.map((r) => (
                        <tr key={`${r.region}-${r.state}-${r.city}`}>
                          <td className={td}><div className="font-medium">{r.city}</div><div className="text-xs text-slate-500">{r.state} · {r.region}</div></td>
                          <td className={`${td} text-right font-mono`}>{formatNum(Math.round(r.orderedLitres))} L{r.orderedKg ? <div className="text-xs text-slate-500">{formatNum(Math.round(r.orderedKg))} Kg</div> : null}</td>
                          <td className={`${td} text-right font-mono`}>{formatINR(r.turnover, true)}</td>
                          <td className={`${td} text-right font-mono`}>{formatNum(Math.round(r.scannedLitres))} L<div className="text-xs text-slate-500">{formatNum(r.scans)} scans</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <Card title="Product-gap alerts — dealers not ordering a category">
              <ul className="divide-y divide-slate-100">
                {data.categoryGaps.map((g) => (
                  <li key={g.category} className="px-4 py-2.5">
                    <button className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setOpenGap(openGap === g.category ? null : g.category)} aria-expanded={openGap === g.category}>
                      <span className="font-medium">{g.category}</span>
                      <span className="flex items-center gap-2 text-sm">
                        <Badge tone={g.dealersMissing ? 'warn' : 'ok'}>{g.dealersMissing ? `${g.dealersMissing} dealer${g.dealersMissing === 1 ? '' : 's'} not ordering` : 'All dealers ordering'}</Badge>
                        {g.dealersMissing > 0 && <span className="text-slate-400">{openGap === g.category ? '▴' : '▾'}</span>}
                      </span>
                    </button>
                    {openGap === g.category && g.dealers.length > 0 && (
                      <p className="mt-1.5 text-xs text-slate-600">{g.dealers.map((d) => `${d.name} (${d.city})`).join(' · ')}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card title="SKU adoption velocity">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr><th className={th}>SKU</th><th className={th}>Dealers stocking it</th><th className={`${th} text-right`}>Volume dispatched</th><th className={`${th} text-right`}>Scans</th><th className={`${th} text-right`}>Scans / month</th><th className={`${th} text-right`}>Painters</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.skus.map((s) => (
                    <tr key={s.id}>
                      <td className={td}><span className="font-mono font-semibold">{s.sku}</span> <span className="text-slate-500">{s.name} · {s.packSize}</span></td>
                      <td className={`${td} min-w-56`}>
                        <div className="flex items-center gap-2" title={`${s.dealersOrdering} of ${s.activeDealers} active dealers ordered this SKU`}>
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[#2a78d6]" style={{ width: `${s.adoptionPct}%` }} /></div>
                          <span className="w-24 text-right font-mono text-xs">{s.adoptionPct}% · {s.dealersOrdering}/{s.activeDealers}</span>
                        </div>
                      </td>
                      <td className={`${td} text-right font-mono`}>{formatNum(Math.round(s.volume))} {s.unit === 'ML' ? 'L' : s.unit}</td>
                      <td className={`${td} text-right font-mono`}>{formatNum(s.scans)}</td>
                      <td className={`${td} text-right font-mono`}>{s.scansPerMonth}</td>
                      <td className={`${td} text-right font-mono`}>{formatNum(s.painters)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card title="Top painters (litres scanned)">
              {data.topPainters.length === 0 ? <Empty>No scans in this period.</Empty> : (
                <ol className="divide-y divide-slate-100">
                  {data.topPainters.map((p, i) => (
                    <li key={p.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <span className="w-5 text-right font-mono text-slate-400">{i + 1}</span>
                      <div className="flex-1"><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.city} · {p.dealerName}</div></div>
                      <div className="text-right font-mono"><div className="font-semibold">{formatNum(Math.round(p.litres))} L</div><div className="text-xs text-slate-500">{p.scans} scans</div></div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
            <Card title="Top dealers (turnover)">
              {data.topDealers.length === 0 ? <Empty>No dispatched orders in this period.</Empty> : (
                <ol className="divide-y divide-slate-100">
                  {data.topDealers.map((d, i) => (
                    <li key={d.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <span className="w-5 text-right font-mono text-slate-400">{i + 1}</span>
                      <div className="flex-1"><div className="font-medium">{d.name}</div><div className="text-xs text-slate-500">{d.code} · {d.city} · {d.region}</div></div>
                      <div className="text-right font-mono"><div className="font-semibold">{formatINR(d.turnover, true)}</div><div className="text-xs text-slate-500">{formatNum(Math.round(d.litres))} L</div></div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card title="Batch consumption speed">
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Batch</th><th className={th}>Redeemed</th><th className={`${th} text-right`}>Per day</th><th className={th}>Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.batches.map((b) => (
                      <tr key={b.id}>
                        <td className={td}><div className="font-mono text-xs font-semibold">{b.batchNumber}</div><div className="text-xs text-slate-500">{b.sku} · {b.campaign ?? 'no campaign'} · {b.daysLive} days</div></td>
                        <td className={`${td} min-w-44`}>
                          <div className="flex items-center gap-2" title={`${b.redeemed} of ${b.total} coupons redeemed`}>
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-[#2a78d6]" style={{ width: `${Math.min(100, b.redeemedPct)}%` }} /></div>
                            <span className="w-16 text-right font-mono text-xs">{b.redeemedPct}%</span>
                          </div>
                        </td>
                        <td className={`${td} text-right font-mono`}>{b.perDay}</td>
                        <td className={td}><Badge tone={statusTone(b.status)}>{b.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title="Campaign ROI">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50"><tr><th className={th}>Campaign</th><th className={`${th} text-right`}>Redeemed</th><th className={`${th} text-right`}>Cash paid</th><th className={`${th} text-right`}>Litres moved</th><th className={`${th} text-right`}>₹ per litre</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.campaigns.map((c) => (
                      <tr key={c.campaign}>
                        <td className={td}><div className="font-medium">{c.campaign}</div><div className="text-xs text-slate-500">{c.batches} batches · {formatNum(c.codes)} codes · {formatNum(c.pointsIssued)} pts</div></td>
                        <td className={`${td} text-right font-mono`}>{formatNum(c.redeemed)}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(c.cashPaid, true)}</td>
                        <td className={`${td} text-right font-mono`}>{formatNum(Math.round(c.litres))} L</td>
                        <td className={`${td} text-right font-mono`}>{c.cashPerLitre != null ? formatINR(c.cashPerLitre) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
          <p className="text-xs text-slate-500">Months: {data.trend.map((r) => monthName(r.month)).join(', ')}.</p>
        </div>
      )}
    </>
  );
}
