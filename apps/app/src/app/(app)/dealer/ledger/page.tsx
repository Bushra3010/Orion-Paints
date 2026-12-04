'use client';

import { useState } from 'react';
import { CouponLedger } from './CouponLedger';
import { Statement } from './Statement';

type Tab = 'statement' | 'coupons';
const TABS: { value: Tab; label: string }[] = [
  { value: 'statement', label: 'Account statement' },
  { value: 'coupons', label: 'Coupon ledger' },
];

/** Dealer ledger: the party account statement (dues, credits, pending items) and the coupon ledger (PRD §4.2 #4). */
export default function LedgerPage() {
  const [tab, setTab] = useState<Tab>('statement');

  return (
    <div className="space-y-3 p-4">
      <h1 className="page-title">Ledger</h1>
      <div role="tablist" aria-label="Ledger" className="grid grid-cols-2 rounded-2xl bg-white p-1 shadow-card ring-1 ring-black/5">
        {TABS.map((t) => (
          <button key={t.value} id={`ledger-tab-${t.value}`} role="tab" aria-selected={tab === t.value} aria-controls={`ledger-panel-${t.value}`}
            onClick={() => setTab(t.value)} className={`min-h-11 rounded-xl text-sm font-bold transition-colors ${tab === t.value ? 'bg-navy text-mango shadow' : 'text-slate-600'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`ledger-panel-${tab}`} aria-labelledby={`ledger-tab-${tab}`}>
        {tab === 'statement' ? <Statement /> : <CouponLedger />}
      </div>
    </div>
  );
}
