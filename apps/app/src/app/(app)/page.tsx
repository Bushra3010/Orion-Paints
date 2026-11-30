'use client';

import Link from 'next/link';
import { usePainter } from '@/components/painter';
import { TxRow } from '@/components/TxRow';
import { Badge, Button, Card, Spinner } from '@/components/ui';
import { signOut } from '@/lib/api';
import { inr, num } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';

/** Monthly litres ring toward the next milestone. */
function Ring({ progress, children }: { progress: number; children: React.ReactNode }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" stroke="#e2e8f0" strokeWidth="10" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="#fb8500" strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.02, progress))} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

export default function HomePage() {
  const t = useT();
  const { lang } = useLang();
  const { me } = usePainter();
  if (!me) return <Spinner />;
  const p = me.painter;
  const m = me.month;
  const kyc = { verified: ['ok', t('home.kyc.verified')], pending: ['warn', t('home.kyc.pending')], rejected: ['bad', t('home.kyc.rejected')] } as const;
  const k = me.kawach;
  const kawachActive = ['active', 'renewal_due'].includes(k.state);

  return (
    <div className="space-y-4 p-4">
      <section>
        <h1 className="text-xl font-extrabold text-navy">{t('home.greeting', { name: p.name.split(' ')[0] })} 🙏</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Badge tone={kyc[p.kycStatus][0]}>{p.kycStatus === 'verified' ? '✓ ' : ''}{kyc[p.kycStatus][1]}</Badge>
          {p.dealer && <span className="text-sm text-slate-600">{t('home.dealer')}: <b>{p.dealer.name}</b>, {p.dealer.city}</span>}
        </div>
      </section>

      <section className="overflow-hidden rounded-3xl bg-navy p-5 text-white shadow-lg">
        <div className="text-sm font-semibold text-white/70">{t('home.balance')}</div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="font-mono text-4xl font-extrabold text-mango">{num(p.rewardPoints, lang)}</span>
          <span className="font-bold text-mango/80">{t('common.pts')}</span>
        </div>
        <p className="mt-1 text-xs text-white/60">{t('home.balanceHint')}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-white/10 px-3 py-2">
            <div className="text-[11px] font-semibold text-white/60">{t('home.monthCash')}</div>
            <div className="font-mono text-lg font-bold">{inr(m.cashEarned, lang)}</div>
          </div>
          <div className="rounded-2xl bg-white/10 px-3 py-2">
            <div className="text-[11px] font-semibold text-white/60">{t('home.lifetimeCash')}</div>
            <div className="font-mono text-lg font-bold">{inr(p.lifetimeCashEarned, lang)}</div>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-white/50">{t('home.cashNote')}</p>
      </section>

      <Card className="flex items-center gap-4 p-4">
        <Ring progress={m.milestone.progress}>
          <div><div className="font-mono text-xl font-extrabold text-navy">{num(Math.round(m.litres), lang)}</div><div className="text-[11px] font-semibold text-slate-500">L</div></div>
        </Ring>
        <div>
          <div className="font-bold text-navy">{t('home.litres')}</div>
          <p className="mt-1 text-sm text-slate-600">
            {m.milestone.next ? t('home.toNext', { left: num(Math.ceil(m.milestone.next - m.litres), lang), next: num(m.milestone.next, lang) }) : t('home.allMilestones')}
          </p>
          <p className="mt-1 text-xs text-slate-500">{t('home.scans', { n: num(m.scans, lang) })}</p>
        </div>
      </Card>

      <Link href="/kawach" className={`flex items-center gap-3 rounded-2xl p-4 ${kawachActive ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-amber-50 ring-1 ring-amber-200'}`}>
        <span aria-hidden className="text-3xl">🛡️</span>
        <div className="flex-1">
          <div className="font-bold text-navy">{t('kawach.title')}</div>
          <div className="text-sm text-slate-600">
            {k.state === 'active' ? t('kawach.state.active')
              : k.state === 'renewal_due' ? t('kawach.state.renewal_due', { days: k.daysLeft ?? 0 })
              : k.state === 'warning' ? t('kawach.state.warning', { days: k.daysLeft ?? 0 })
              : k.state === 'expired' ? t('kawach.state.expired')
              : k.state === 'pending_submission' || k.state === 'submitted_to_insurer' ? t('kawach.tracker.title')
              : t('home.kawachCta')}
          </div>
        </div>
        <span aria-hidden className="text-xl text-slate-400">›</span>
      </Link>

      <Card>
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="font-bold text-navy">{t('home.recent')}</h2>
          <Link href="/activity" className="text-sm font-semibold text-amber-brand">{t('home.seeAll')}</Link>
        </div>
        {me.recentTransactions.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-500">{t('home.noTx')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">{me.recentTransactions.map((tx) => <TxRow key={tx.id} tx={tx} />)}</ul>
        )}
      </Card>

      <section className="rounded-3xl bg-gradient-to-br from-mango to-amber-brand p-5 text-navy">
        <div className="text-lg font-extrabold">{t('home.promoTitle')}</div>
        <p className="mt-1 text-sm text-navy/80">{t('home.promoText')}</p>
        <Link href="/store" className="mt-3 inline-flex min-h-12 items-center rounded-xl bg-navy px-5 font-bold text-white">{t('home.promoCta')} →</Link>
      </section>

      <div className="pt-2 text-center">
        <Button variant="ghost" onClick={signOut} className="text-slate-500">{t('common.signOut')} · {p.phone}</Button>
      </div>
    </div>
  );
}
