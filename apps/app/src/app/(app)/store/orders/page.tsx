'use client';

import Link from 'next/link';
import { Badge, Card, ErrorState, Spinner } from '@/components/ui';
import { imageSrc, useApi } from '@/lib/api';
import { dateTime, num } from '@/lib/format';
import { useLang, useT, useTx } from '@/lib/i18n';
import { CATEGORY_ICON, type RewardOrder } from '@/lib/types';

const STEPS = ['confirmed', 'processing', 'dispatched', 'delivered'] as const;

/** Life Store orders with the courier tracking timeline. */
export default function OrdersPage() {
  const t = useT();
  const tr = useTx();
  const { lang } = useLang();
  const { data, error, reload } = useApi<{ orders: RewardOrder[] }>('/painter/life-store/orders');

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <Link href="/store" aria-label={t('common.back')} className="grid h-11 w-11 place-items-center rounded-full text-xl text-navy active:bg-slate-200">←</Link>
        <h1 className="text-xl font-extrabold text-navy">{t('store.myOrders')}</h1>
      </div>
      {data.orders.length === 0 && <p className="py-12 text-center text-slate-500">{t('store.noOrders')}</p>}
      {data.orders.map((o) => {
        const idx = STEPS.indexOf(o.status as (typeof STEPS)[number]);
        const times = [o.createdAt, o.processingAt, o.dispatchedAt, o.deliveredAt];
        return (
          <Card key={o.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono text-sm font-bold text-navy">{o.orderNumber}</div>
                <div className="text-xs text-slate-500">{dateTime(o.createdAt, lang)}</div>
              </div>
              <Badge tone={o.status === 'delivered' ? 'ok' : o.status === 'cancelled' ? 'neutral' : 'info'}>{tr(`order.${o.status}`, o.status)}</Badge>
            </div>
            <ul className="mt-3 space-y-2">
              {o.items.map((i) => {
                const src = imageSrc(i.imageUrl);
                return (
                  <li key={i.productId} className="flex items-center gap-3">
                    <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-slate-100 text-2xl">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : <span aria-hidden>{CATEGORY_ICON[i.category] ?? '🎁'}</span>}
                    </div>
                    <div className="flex-1 text-sm"><div className="font-semibold">{i.name}</div><div className="text-slate-500">× {i.quantity}</div></div>
                    <div className="font-mono text-sm font-bold text-amber-brand">{num(i.lineTotal, lang)}</div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex justify-between border-t border-slate-100 pt-2 font-mono text-sm font-bold"><span className="font-sans">{t('store.total')}</span><span>{num(o.totalPoints, lang)} {t('common.pts')}</span></div>

            {o.status === 'cancelled' ? (
              <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{o.cancelReason}</p>
            ) : (
              <ol className="mt-4 space-y-0">
                {STEPS.map((s, i) => (
                  <li key={s} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${i <= idx ? 'bg-ok text-white' : 'bg-slate-200 text-slate-400'}`}>{i <= idx ? '✓' : i + 1}</span>
                      {i < STEPS.length - 1 && <span className={`h-6 w-0.5 ${i < idx ? 'bg-ok' : 'bg-slate-200'}`} />}
                    </div>
                    <div className="pb-2 text-sm">
                      <div className={i <= idx ? 'font-semibold text-navy' : 'text-slate-400'}>{tr(`order.${s}`, s)}</div>
                      {i <= idx && times[i] && <div className="text-xs text-slate-500">{dateTime(times[i], lang)}</div>}
                      {s === 'dispatched' && i <= idx && o.trackingNumber && (
                        <div className="text-xs font-semibold text-slate-700">{t('order.tracking', { carrier: o.carrier ?? '', no: o.trackingNumber })}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        );
      })}
    </div>
  );
}
