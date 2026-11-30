'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Empty, Field, Input, Modal, Spinner, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatINR, formatNum } from '@/lib/format';
import type { Dealer } from '@/lib/types';

interface Flow { volume: number; packs: number; turnover: number }
interface SkuRow {
  id: string; sku: string; name: string; category: string; unit: string; packSize: string; colorSwatch: string;
  monthly: { purchased: Flow; scanned: Flow }; yearly: { purchased: Flow; scanned: Flow };
}
interface Gap { productId: string; sku: string; name: string; category: string; regionAdoptionPct: number; regionBuyers: number; regionDealers: number; regionVolume: number; unit: string }
interface Consumption { monthLabel: string; yearLabel: string; skus: SkuRow[]; productGaps: Gap[] }
interface Ledger { creditLimit: number; creditAvailable: number; outstanding: number; entries: { id: string; type: string; amount: number; referenceNo: string | null; description: string; createdAt: string; runningBalance: number }[] }

const vol = (v: number, unit: string) => (v ? `${formatNum(Math.round(v))} ${unit}` : '—');

export function DealerDetail({ dealer, month, onClose, onChanged }: { dealer: Dealer; month: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [tab, setTab] = useState<'sku' | 'gaps' | 'ledger'>('sku');
  const [data, setData] = useState<Consumption | null>(null);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Consumption>(`/admin/dealers/${dealer.id}/consumption${month ? `?month=${month}` : ''}`).then(setData).catch((e) => setError(e.message));
  }, [dealer.id, month]);
  const loadLedger = () => api<Ledger>(`/admin/dealers/${dealer.id}/ledger`).then(setLedger).catch((e) => setError(e.message));
  useEffect(() => {
    if (tab === 'ledger' && !ledger) loadLedger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const moved = data?.skus.filter((s) => s.yearly.purchased.packs || s.yearly.scanned.packs || s.monthly.purchased.packs) ?? [];

  return (
    <Modal open wide title={dealer.name} onClose={onClose}>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="font-mono">{dealer.code}</span><span>{dealer.city}, {dealer.state} · {dealer.region}</span>
        <span>{dealer.contactPerson} · {dealer.phone}</span><span>{formatNum(dealer.mappedPainters)} painters</span>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'sku', label: 'Product-wise Maal Khapat' },
        { value: 'gaps', label: <>Product gaps {data && <Badge tone={data.productGaps.length ? 'warn' : 'ok'}>{String(data.productGaps.length)}</Badge>}</> },
        { value: 'ledger', label: 'Party ledger & credit' },
      ]} />
      <div className="pt-4">
        {error && <Alert>{error}</Alert>}
        {tab === 'sku' && (!data ? <Spinner /> : moved.length === 0 ? <Empty>No paint moved this financial year.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th} rowSpan={2}>SKU</th>
                  <th className={`${th} border-l border-slate-200 text-center`} colSpan={2}>{data.monthLabel}</th>
                  <th className={`${th} border-l border-slate-200 text-center`} colSpan={3}>{data.yearLabel}</th>
                </tr>
                <tr>
                  <th className={`${th} border-l border-slate-200 text-right`}>Dispatched</th><th className={`${th} text-right`}>Scanned</th>
                  <th className={`${th} border-l border-slate-200 text-right`}>Dispatched</th><th className={`${th} text-right`}>Turnover</th><th className={`${th} text-right`}>Scanned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {moved.map((s) => (
                  <tr key={s.id}>
                    <td className={td}>
                      <div className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm ring-1 ring-black/10" style={{ background: s.colorSwatch }} /><span className="font-mono font-semibold">{s.sku}</span></div>
                      <div className="text-slate-500">{s.name} · {s.packSize}</div>
                    </td>
                    <td className={`${td} border-l border-slate-100 text-right font-mono`}>{vol(s.monthly.purchased.volume, s.unit)}</td>
                    <td className={`${td} text-right font-mono text-slate-500`}>{vol(s.monthly.scanned.volume, s.unit)}</td>
                    <td className={`${td} border-l border-slate-100 text-right font-mono`}>{vol(s.yearly.purchased.volume, s.unit)}</td>
                    <td className={`${td} text-right font-mono`}>{formatINR(s.yearly.purchased.turnover, true)}</td>
                    <td className={`${td} text-right font-mono text-slate-500`}>{vol(s.yearly.scanned.volume, s.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">Dispatched = factory orders dispatched or delivered to the dealer. Scanned = buckets whose coupon was redeemed at this counter.</p>
          </div>
        ))}

        {tab === 'gaps' && (!data ? <Spinner /> : data.productGaps.length === 0 ? <Empty>No gaps — this dealer stocks everything its territory buys.</Empty> : (
          <>
            <p className="mb-3 text-slate-600">SKUs that other dealers in <strong>{dealer.region}</strong> buy but {dealer.name} has not ordered in the last 12 months. Pitch these first.</p>
            <table className="w-full">
              <thead className="bg-slate-50"><tr><th className={th}>SKU</th><th className={th}>Category</th><th className={th}>Territory adoption</th><th className={`${th} text-right`}>Territory volume (12 mo)</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.productGaps.map((g) => (
                  <tr key={g.productId}>
                    <td className={td}><div className="font-mono text-xs font-semibold">{g.sku}</div><div className="text-xs text-slate-500">{g.name}</div></td>
                    <td className={td}>{g.category}</td>
                    <td className={`${td} min-w-44`}>
                      <div className="text-xs">{g.regionBuyers} of {g.regionDealers} dealers · {g.regionAdoptionPct}%</div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-amber-brand" style={{ width: `${g.regionAdoptionPct}%` }} /></div>
                    </td>
                    <td className={`${td} text-right font-mono text-xs`}>{vol(g.regionVolume, g.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ))}

        {tab === 'ledger' && (!ledger ? <Spinner /> : (
          <>
            <div className="mb-4 grid grid-cols-3 gap-3 text-center">
              {[['Credit limit', ledger.creditLimit], ['Outstanding', ledger.outstanding], ['Available', ledger.creditAvailable]].map(([k, v]) => (
                <div key={k as string} className="rounded-md bg-slate-50 p-2"><div className="text-xs text-slate-500">{k}</div><div className="font-mono font-bold text-navy">{formatINR(v as number, true)}</div></div>
              ))}
            </div>
            {can('dealers', 'approve') && <PaymentForm dealerId={dealer.id} onDone={() => { loadLedger(); onChanged(); }} />}
            {ledger.entries.length === 0 ? <Empty>No ledger entries yet.</Empty> : (
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Date</th><th className={th}>Entry</th><th className={`${th} text-right`}>Debit</th><th className={`${th} text-right`}>Credit</th><th className={`${th} text-right`}>Balance</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.entries.map((e) => (
                      <tr key={e.id}>
                        <td className={`${td} whitespace-nowrap`}>{formatDate(e.createdAt)}</td>
                        <td className={td}>{e.description}</td>
                        <td className={`${td} text-right font-mono`}>{e.amount > 0 ? formatINR(e.amount) : ''}</td>
                        <td className={`${td} text-right font-mono text-emerald-700`}>{e.amount < 0 ? formatINR(-e.amount) : ''}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(e.runningBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ))}
      </div>
    </Modal>
  );
}

function PaymentForm({ dealerId, onDone }: { dealerId: string; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/dealers/${dealerId}/payments`, { method: 'POST', body: { amount: Number(amount), reference } });
      toast('Payment recorded');
      setAmount('');
      setReference('');
      onDone();
    } catch (err) {
      toast((err as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-2 rounded-md border border-slate-200 p-3">
      <Field label="Payment received (₹)" className="w-44"><Input required type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="UTR / cheque no." className="w-52"><Input required minLength={2} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</Button>
    </form>
  );
}
