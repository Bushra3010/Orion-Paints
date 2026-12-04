'use client';

import { useEffect, useState } from 'react';
import { TxRow } from '@/components/TxRow';
import { Button, Card, ErrorState, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { num } from '@/lib/format';
import { useT, type Key } from '@/lib/i18n';
import type { WalletTx } from '@/lib/types';

type Filter = 'all' | 'earned' | 'store' | 'kawach';
interface WalletResponse {
  summary: { balance: number; earnedScans: number; bonuses: number; redeemedStore: number; kawachDeductions: number };
  transactions: WalletTx[];
  total: number;
}

export default function WalletPage() {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<WalletResponse | null>(null);
  const [list, setList] = useState<WalletTx[]>([]);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let live = true;
    api<WalletResponse>(`/painter/wallet?type=${filter}&page=${page}&pageSize=30`)
      .then((d) => {
        if (!live) return;
        setData(d);
        setList((xs) => (page === 1 ? d.transactions : [...xs, ...d.transactions]));
        setError(null);
      })
      .catch((e) => live && setError(e));
    return () => { live = false; };
  }, [filter, page]);

  if (error) return <ErrorState error={error} onRetry={() => setPage(1)} />;
  if (!data) return <Spinner />;
  const s = data.summary;
  const tiles: [Key, number, string, string][] = [
    ['wallet.earned', s.earnedScans, 'text-emerald-700', 'bg-emerald-500'],
    ['wallet.bonus', s.bonuses, 'text-emerald-700', 'bg-mango'],
    ['wallet.store', s.redeemedStore, 'text-rose-600', 'bg-amber-brand'],
    ['wallet.kawach', s.kawachDeductions, 'text-rose-600', 'bg-navy'],
  ];

  return (
    <div className="space-y-4 p-4">
      <h1 className="page-title">{t('wallet.title')}</h1>
      <section className="relative overflow-hidden rounded-3xl bg-navy p-6 text-center text-white shadow-[0_18px_40px_-18px_rgb(11_11_15/0.8)]">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-brand" />
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-amber-brand/30 blur-3xl" />
        <div className="relative text-xs font-bold uppercase tracking-[0.14em] text-white/65">{t('home.balance')}</div>
        <div className="relative mt-1 font-mono text-5xl font-black tracking-tight text-mango">{num(s.balance)} <span className="text-lg font-extrabold text-amber-brand">{t('common.pts')}</span></div>
      </section>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([k, v, c, bar]) => (
          <Card key={k} className="relative overflow-hidden p-3.5 pl-4">
            <span aria-hidden className={`absolute inset-y-0 left-0 w-1.5 ${bar}`} />
            <div className="text-xs font-semibold text-slate-600">{t(k)}</div>
            <div className={`font-mono text-2xl font-black ${c}`}>{num(v)}</div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <h2 className="font-extrabold text-navy">{t('wallet.statement')}</h2>
        </div>
        <div role="tablist" className="flex gap-2 overflow-x-auto px-4 py-3">
          {(['all', 'earned', 'store', 'kawach'] as const).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => { setFilter(f); setPage(1); }}
              className={`min-h-11 whitespace-nowrap rounded-full px-4 text-sm font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${filter === f ? 'bg-navy text-mango shadow-[0_6px_14px_-6px_rgb(11_11_15/0.6)]' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {t(`wallet.filter.${f}`)}
            </button>
          ))}
        </div>
        {list.length === 0 ? <p className="px-4 pb-6 text-center text-sm text-slate-500">{t('wallet.empty')}</p> : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">{list.map((tx) => <TxRow key={tx.id} tx={tx} />)}</ul>
        )}
        {list.length < data.total && (
          <div className="p-3"><Button variant="outline" block onClick={() => setPage((p) => p + 1)}>{t('wallet.more')}</Button></div>
        )}
      </Card>
    </div>
  );
}
