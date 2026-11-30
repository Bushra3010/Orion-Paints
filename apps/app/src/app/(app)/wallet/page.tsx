'use client';

import { useEffect, useState } from 'react';
import { TxRow } from '@/components/TxRow';
import { Button, Card, ErrorState, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { num } from '@/lib/format';
import { useLang, useT, type Key } from '@/lib/i18n';
import type { WalletTx } from '@/lib/types';

type Filter = 'all' | 'earned' | 'store' | 'kawach';
interface WalletResponse {
  summary: { balance: number; earnedScans: number; bonuses: number; redeemedStore: number; kawachDeductions: number };
  transactions: WalletTx[];
  total: number;
}

export default function WalletPage() {
  const t = useT();
  const { lang } = useLang();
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
  const tiles: [Key, number, string][] = [
    ['wallet.earned', s.earnedScans, 'text-emerald-600'],
    ['wallet.bonus', s.bonuses, 'text-emerald-600'],
    ['wallet.store', s.redeemedStore, 'text-bad'],
    ['wallet.kawach', s.kawachDeductions, 'text-bad'],
  ];

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-extrabold text-navy">{t('wallet.title')}</h1>
      <section className="rounded-3xl bg-navy p-5 text-center text-white">
        <div className="text-sm text-white/70">{t('home.balance')}</div>
        <div className="font-mono text-4xl font-extrabold text-mango">{num(s.balance, lang)} <span className="text-lg">{t('common.pts')}</span></div>
      </section>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([k, v, c]) => (
          <Card key={k} className="p-3">
            <div className="text-xs font-semibold text-slate-500">{t(k)}</div>
            <div className={`font-mono text-xl font-bold ${c}`}>{num(v, lang)}</div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex items-center justify-between gap-2 px-4 pt-3">
          <h2 className="font-bold text-navy">{t('wallet.statement')}</h2>
        </div>
        <div role="tablist" className="flex gap-2 overflow-x-auto px-4 py-3">
          {(['all', 'earned', 'store', 'kawach'] as const).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => { setFilter(f); setPage(1); }}
              className={`min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${filter === f ? 'bg-navy text-white' : 'bg-slate-100 text-slate-600'}`}>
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
