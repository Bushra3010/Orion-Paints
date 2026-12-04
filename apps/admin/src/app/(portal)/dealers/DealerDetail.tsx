'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Empty, Field, Input, Modal, Select, Spinner, Tabs, td, th, toast } from '@/components/ui';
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
interface Bill { id: string; orderNumber: string; billDate: string; status: string; amount: number; paid: number; due: number; ageDays: number }
interface Ledger {
  creditLimit: number; creditAvailable: number; outstanding: number; totalDue: number; onAccount: number;
  openBills: Bill[]; settledBills: Bill[]; paymentModes: { value: string; label: string }[];
  entries: {
    id: string; type: string; amount: number; referenceNo: string | null; description: string; createdAt: string; runningBalance: number;
    paymentMode: string | null; settledBills: { orderNumber: string; amount: number }[] | null;
  }[];
}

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
            <div className="mb-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
              {([['Credit limit', ledger.creditLimit], ['Outstanding', ledger.outstanding], ['Available', ledger.creditAvailable], ['On account (advance)', ledger.onAccount]] as const).map(([k, v]) => (
                <div key={k} className="rounded-md bg-slate-50 p-2"><div className="text-xs text-slate-500">{k}</div><div className="font-mono font-bold text-navy">{formatINR(v, true)}</div></div>
              ))}
            </div>
            {can('dealers', 'approve') && <PaymentForm dealerId={dealer.id} modes={ledger.paymentModes} bills={ledger.openBills} onDone={() => { loadLedger(); onChanged(); }} />}
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Open bills · {formatINR(ledger.totalDue)} due</h4>
            {ledger.openBills.length === 0 ? <p className="mb-4 text-xs text-slate-500">No dues — every bill is cleared.</p> : (
              <div className="mb-4 max-h-48 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Bill</th><th className={th}>Date</th><th className={`${th} text-right`}>Amount</th><th className={`${th} text-right`}>Cleared</th><th className={`${th} text-right`}>Due</th><th className={`${th} text-right`}>Age</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.openBills.map((b) => (
                      <tr key={b.id}>
                        <td className={`${td} font-mono font-semibold`}>{b.orderNumber}{b.status === 'backorder' && <span className="ml-1"><Badge tone="warn">pending stock</Badge></span>}</td>
                        <td className={td}>{formatDate(b.billDate)}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(b.amount)}</td>
                        <td className={`${td} text-right font-mono text-emerald-700`}>{Number(b.paid) ? formatINR(b.paid) : '—'}</td>
                        <td className={`${td} text-right font-mono font-semibold`}>{formatINR(b.due)}</td>
                        <td className={`${td} text-right`}><Badge tone={b.ageDays > 30 ? 'bad' : b.ageDays > 15 ? 'warn' : 'neutral'}>{`${b.ageDays} d`}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {ledger.entries.length === 0 ? <Empty>No ledger entries yet.</Empty> : (
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Date</th><th className={th}>Entry</th><th className={`${th} text-right`}>Debit</th><th className={`${th} text-right`}>Credit</th><th className={`${th} text-right`}>Balance</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {ledger.entries.map((e) => (
                      <tr key={e.id}>
                        <td className={`${td} whitespace-nowrap`}>{formatDate(e.createdAt)}</td>
                        <td className={td}>
                          {e.description}
                          {e.settledBills?.length ? <div className="text-[11px] text-emerald-700">Settled: {e.settledBills.map((b) => `${b.orderNumber} ${formatINR(b.amount)}`).join(' · ')}</div> : null}
                        </td>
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

function PaymentForm({ dealerId, modes, bills, onDone }: { dealerId: string; modes: { value: string; label: string }[]; bills: Bill[]; onDone: () => void }) {
  const [mode, setMode] = useState('bank');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [billId, setBillId] = useState('');
  const [busy, setBusy] = useState(false);
  const isBank = mode === 'bank';
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/dealers/${dealerId}/payments`, { method: 'POST', body: { amount: Number(amount), mode, reference: reference.trim() || undefined, billId: billId || undefined } });
      toast(billId ? 'Entry recorded against the bill — any excess cleared the oldest dues' : 'Entry recorded — oldest bills cleared first');
      setAmount('');
      setReference('');
      setBillId('');
      onDone();
    } catch (err) {
      toast((err as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="mb-4 rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Payment mode" className="w-48">
          <Select value={mode} onChange={(e) => setMode(e.target.value)}>
            {modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </Field>
        <Field label="Amount (₹)" className="w-36"><Input required type="number" min={0.01} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={isBank ? 'UTR / transaction ref.' : 'Reference / details'} className="w-52">
          <Input required={isBank} minLength={isBank ? 4 : undefined} placeholder={isBank ? 'e.g. UTR 4123…' : 'optional'} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label="Apply to bill" className="w-56">
          <Select value={billId} onChange={(e) => setBillId(e.target.value)}>
            <option value="">Oldest bills first (auto)</option>
            {bills.map((b) => <option key={b.id} value={b.id}>{b.orderNumber} · {formatINR(b.due)} due</option>)}
          </Select>
        </Field>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</Button>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Tally-style bill-wise adjustment: the entry clears the chosen bill first; anything left over clears the next oldest dues automatically, and any balance stays on account for the next bill.</p>
    </form>
  );
}
