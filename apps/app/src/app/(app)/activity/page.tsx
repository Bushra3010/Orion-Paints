'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { TxRow } from '@/components/TxRow';
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { inr } from '@/lib/format';
import { useLang, useT, useTx } from '@/lib/i18n';
import type { WalletTx } from '@/lib/types';

interface Item extends WalletTx {
  scan: { serial: string; cashPaid: number; product: string; packSize: string; batchNumber: string; dealerName: string; dealerCity: string } | null;
  storeOrder: { id: string; orderNumber: string; status: string } | null;
  kawach: { id: string; status: string } | null;
}

/** PRD §4.3.5: every bucket scan, Life Store order and Kawach entry in one chronological feed. */
export default function ActivityPage() {
  const t = useT();
  const tr = useTx();
  const { lang } = useLang();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Item[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let live = true;
    api<{ items: Item[]; hasMore: boolean }>(`/painter/timeline?page=${page}&pageSize=30`)
      .then((d) => {
        if (!live) return;
        setItems((xs) => (page === 1 || !xs ? d.items : [...xs, ...d.items]));
        setHasMore(d.hasMore);
      })
      .catch((e) => live && setError(e));
    return () => { live = false; };
  }, [page]);

  if (error) return <ErrorState error={error} />;
  if (!items) return <Spinner />;

  return (
    <div className="space-y-4 p-4">
      <h1 className="text-xl font-extrabold text-navy">{t('activity.title')}</h1>
      <Card>
        {items.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">{t('home.noTx')}</p> : (
          <ul className="divide-y divide-slate-100">
            {items.map((it) => (
              <TxRow key={it.id} tx={it} sub={
                it.scan ? (
                  <div className="mt-1 space-y-0.5 text-xs text-slate-600">
                    <div className="font-semibold">{it.scan.product} {it.scan.packSize}</div>
                    <div>{t('activity.at', { dealer: it.scan.dealerName })} · {t('activity.batch')} <span className="font-mono">{it.scan.batchNumber}</span></div>
                    <div>{t('activity.cashPaid')}: <b className="font-mono">{inr(it.scan.cashPaid, lang)}</b></div>
                  </div>
                ) : it.storeOrder ? (
                  <Link href="/store/orders" className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-brand">
                    <span className="font-mono">{it.storeOrder.orderNumber}</span>
                    <Badge tone={it.storeOrder.status === 'delivered' ? 'ok' : it.storeOrder.status === 'cancelled' ? 'neutral' : 'info'}>{tr(`order.${it.storeOrder.status}`, it.storeOrder.status)}</Badge>
                  </Link>
                ) : it.kawach ? (
                  <Link href="/kawach" className="mt-1 inline-block text-xs font-semibold text-amber-brand">{t('kawach.title')} →</Link>
                ) : null
              } />
            ))}
          </ul>
        )}
        {hasMore && <div className="p-3"><Button variant="outline" block onClick={() => setPage((p) => p + 1)}>{t('wallet.more')}</Button></div>}
      </Card>
    </div>
  );
}
