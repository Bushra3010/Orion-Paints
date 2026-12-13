'use client';

import { useState } from 'react';
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui';
import { useApi } from '@/lib/api';
import { date, inr } from '@/lib/format';
import type { DealerBill, DealerLedgerEntry, DealerPaymentMode, DealerPendingOrder, DealerStatement } from '@/lib/types';

/** Rupees with paise, for statement lines that must tie out with the party ledger. */
const rs = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

const MODE_LABEL: Record<DealerPaymentMode, string> = { cn: 'CN adjustment', rebate: 'Rebate', bank: 'UPI / bank transfer', cash: 'Cash', cd: 'Cash discount (CD)' };
const TYPE_LABEL: Record<DealerLedgerEntry['type'], string> = {
  order: 'Bill', order_cancel: 'Bill cancelled', order_revision: 'Bill revised', payment: 'Payment', credit_note: 'Credit note', adjustment: 'Adjustment', debit_note: 'Debit note (DN)',
};
const ORDER_STATUS: Record<DealerPendingOrder['status'], { label: string; tone: 'warn' | 'info' | 'neutral' }> = {
  backorder: { label: 'Pending stock', tone: 'warn' },
  submitted: { label: 'Submitted', tone: 'warn' },
  processing: { label: 'Processing', tone: 'info' },
  dispatched: { label: 'Dispatched', tone: 'info' },
};
/** Fallback for statements without due dates: the standard 60 days of credit from the bill date. */
const OVERDUE_DAYS = 60;
const lateBy = (b: DealerBill) => b.overdueDays ?? b.ageDays - OVERDUE_DAYS;

/** Balance as a ledger shows it: Dr = dealer owes Orion, Cr = advance with Orion. */
const drCr = (v: number) => (Math.abs(v) < 0.005 ? rs(0) : `${rs(Math.abs(v))} ${v > 0 ? 'Dr' : 'Cr'}`);

/** Dealer account statement: dues, credit, bill-wise outstanding, pending orders and party-ledger lines. */
export function Statement() {
  const { data, error, reload } = useApi<DealerStatement>('/dealer/statement');
  const [showAll, setShowAll] = useState(false);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  const usedPct = data.creditLimit > 0 ? Math.min(100, Math.max(0, (data.outstanding / data.creditLimit) * 100)) : 0;
  const entries = showAll ? data.entries : data.entries.slice(0, 25);
  const overdue = data.openBills.filter((b) => lateBy(b) > 0);
  const creditDays = data.creditDays ?? OVERDUE_DAYS;

  return (
    <div className="space-y-4">
      {/* Summary */}
      <div className="grid grid-cols-2 gap-2">
        <Card className="p-3">
          <div className="text-xs font-semibold text-slate-500">Outstanding dues</div>
          <div className={`font-mono text-xl font-bold ${data.totalDue > 0 ? 'text-navy' : 'text-emerald-700'}`}>{rs(data.totalDue)}</div>
          <div className="text-[11px] text-slate-500">
            {data.openBills.length ? `${data.openBills.length} bill${data.openBills.length === 1 ? '' : 's'} open` : 'No bills due'}
            {overdue.length > 0 && <span className="font-semibold text-bad"> · {overdue.length} past {creditDays}-day credit</span>}
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-xs font-semibold text-slate-500">Credit available</div>
          <div className="font-mono text-xl font-black text-navy">{rs(data.creditAvailable)}</div>
          <div className="text-[11px] text-slate-500">of {inr(data.creditLimit)} limit</div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100" role="meter" aria-label="Credit used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usedPct)}>
            <div className={`h-full rounded-full ${usedPct > 90 ? 'bg-bad' : 'bg-gradient-to-r from-amber-brand to-mango'}`} style={{ width: `${usedPct}%` }} />
          </div>
        </Card>
        {data.onAccount > 0 && (
          <Card className="col-span-2 flex items-center justify-between p-3">
            <div>
              <div className="text-xs font-semibold text-slate-500">Advance / on account</div>
              <div className="text-[11px] text-slate-500">Credit not yet used against a bill — it clears your next bills</div>
            </div>
            <div className="font-mono text-lg font-bold text-emerald-700">{rs(data.onAccount)}</div>
          </Card>
        )}
      </div>

      {/* This month */}
      <Card className="p-3">
        <h2 className="mb-2 text-sm font-bold text-navy">This month</h2>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Billed', data.thisMonth.billed, 'text-navy'],
            ['Payments received', data.thisMonth.paid, 'text-emerald-700'],
            ['Credit notes credited', data.thisMonth.creditNotes, 'text-emerald-700'],
          ].map(([k, v, c]) => (
            <div key={k as string} className="rounded-xl bg-slate-50 px-1 py-2">
              <dt className="text-[11px] font-semibold leading-tight text-slate-500">{k}</dt>
              <dd className={`mt-0.5 font-mono text-sm font-bold ${c}`}>{inr(v as number)}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {data.creditNotesAwaitingPosting.n > 0 && (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>{data.creditNotesAwaitingPosting.n} coupon credit note{data.creditNotesAwaitingPosting.n === 1 ? '' : 's'}</b> worth <b className="font-mono">{rs(data.creditNotesAwaitingPosting.amount)}</b> {data.creditNotesAwaitingPosting.n === 1 ? 'is' : 'are'} waiting to be posted. Orion credits them to your account once approved — see the Coupon ledger tab.
        </p>
      )}

      {/* Bills due */}
      <section aria-labelledby="bills-due">
        <h2 id="bills-due" className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">Bills due{data.openBills.length ? ` (${data.openBills.length})` : ''}</h2>
        <Card>
          {data.openBills.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">All bills are cleared. 🎉</p> : (
            <ul className="divide-y divide-slate-100">
              {data.openBills.map((b) => <BillRow key={b.id} b={b} />)}
            </ul>
          )}
        </Card>
        {data.settledBills.length > 0 && (
          <details className="mt-2 rounded-2xl bg-white ring-1 ring-slate-200 shadow-card">
            <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-navy">Recently settled bills ({data.settledBills.length})</summary>
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {data.settledBills.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span><span className="font-mono font-semibold text-navy">{b.orderNumber}</span> <span className="text-xs text-slate-500">· {date(b.billDate)}</span></span>
                  <span className="text-right"><span className="font-mono">{rs(b.amount)}</span> <Badge tone="ok">Paid</Badge></span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* Pending orders */}
      <section aria-labelledby="pending-orders">
        <h2 id="pending-orders" className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">Pending orders{data.pendingOrders.length ? ` (${data.pendingOrders.length})` : ''}</h2>
        <Card>
          {data.pendingOrders.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">No orders in progress.</p> : (
            <ul className="divide-y divide-slate-100">
              {data.pendingOrders.map((o) => {
                const st = ORDER_STATUS[o.status] ?? { label: o.status, tone: 'neutral' as const };
                return (
                  <li key={o.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-navy">{o.orderNumber}</div>
                      <div className="text-xs text-slate-500">
                        {date(o.createdAt)}{o.backorderOfNumber && <> · from <span className="font-mono">{o.backorderOfNumber}</span></>}
                        {o.status === 'dispatched' && o.dispatchDocket && <> · docket <span className="font-mono">{o.dispatchDocket}</span>{o.carrier ? ` (${o.carrier})` : ''}</>}
                      </div>
                      {o.status === 'backorder' && <div className="text-[11px] text-amber-800">Will be billed and dispatched when stock is available</div>}
                      {o.revisionNote && <div className="text-[11px] text-slate-600">{o.revisionNote}</div>}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono font-bold text-navy">{inr(o.grandTotal)}</div>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </section>

      {/* Ledger lines */}
      <section aria-labelledby="ledger-lines">
        <h2 id="ledger-lines" className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">Party ledger</h2>
        <Card>
          {data.entries.length === 0 ? <p className="px-4 py-6 text-center text-sm text-slate-500">No entries yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {entries.map((e) => <EntryRow key={e.id} e={e} />)}
            </ul>
          )}
        </Card>
        {data.entries.length > entries.length && (
          <Button variant="outline" block className="mt-2" onClick={() => setShowAll(true)}>Show all {data.entries.length} entries</Button>
        )}
        <p className="mt-2 px-1 text-[11px] text-slate-500">Dr = you owe Orion · Cr = credit in your favour. Balance shown after each entry.</p>
      </section>
    </div>
  );
}

function BillRow({ b }: { b: DealerBill }) {
  const late = lateBy(b) > 0;
  const days = lateBy(b);
  return (
    <li className={`px-4 py-3 ${late ? 'bg-rose-50/60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono font-semibold text-navy">{b.orderNumber}{b.kind === 'debit_note' && <span className="ml-1 font-sans"><Badge tone="info">Debit note</Badge></span>}</div>
          {Number(b.debitNotes) > 0 && <div className="text-[11px] text-sky-700">Includes debit note {inr(Number(b.debitNotes))}</div>}
          <div className="text-xs text-slate-500">Billed {date(b.billDate)}{b.dueDate && <> · due by <b className={late ? 'text-bad' : 'text-navy'}>{date(b.dueDate)}</b></>}</div>
          {b.billNote && <div className="mt-0.5 text-[11px] text-slate-600">Tally / challan: <span className="font-mono font-semibold">{b.billNote}</span></div>}
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-mono font-bold ${late ? 'text-bad' : 'text-navy'}`}>{rs(b.due)}</div>
          <Badge tone={late ? 'bad' : days > -7 ? 'warn' : 'neutral'}>{late ? `${days} day${days === 1 ? '' : 's'} overdue` : days === 0 ? 'due today' : `due in ${-days} day${days === -1 ? '' : 's'}`}</Badge>
        </div>
      </div>
      <div className="mt-1 flex gap-3 text-[11px] text-slate-500">
        <span>Bill <span className="font-mono">{rs(b.amount)}</span></span>
        <span>Paid <span className="font-mono">{rs(b.paid)}</span></span>
        <span>Due <span className="font-mono">{rs(b.due)}</span></span>
      </div>
    </li>
  );
}

function EntryRow({ e }: { e: DealerLedgerEntry }) {
  const credit = e.amount < 0;
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-navy">{e.description || TYPE_LABEL[e.type]}</div>
          <div className="text-xs text-slate-500">
            {date(e.createdAt)} · {TYPE_LABEL[e.type] ?? e.type}{e.referenceNo && <> · <span className="font-mono">{e.referenceNo}</span></>}
          </div>
          {e.paymentMode && <div className="mt-1"><Badge tone="info">{MODE_LABEL[e.paymentMode] ?? e.paymentMode}</Badge></div>}
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-mono font-bold ${credit ? 'text-emerald-700' : 'text-navy'}`}>
            <span className="sr-only">{credit ? 'Credit' : 'Debit'} </span>{credit ? '−' : '+'}{rs(Math.abs(e.amount))}
          </div>
          <div className="text-[11px] text-slate-500">{credit ? 'Credit' : 'Debit'}</div>
          <div className="font-mono text-[11px] text-slate-500">Bal {drCr(e.runningBalance)}</div>
        </div>
      </div>
      {e.settledBills && e.settledBills.length > 0 && (
        <div className="mt-1 text-[11px] text-emerald-800">
          Settled: {e.settledBills.map((s, i) => (
            <span key={`${s.orderNumber}-${i}`}>{i > 0 && ', '}<span className="font-mono">{s.orderNumber}</span> {rs(s.amount)}</span>
          ))}
        </div>
      )}
    </li>
  );
}
