'use client';

import Link from 'next/link';
import { usePainter } from '@/components/painter';
import { REWARD_ICON, type PainterScheme } from '@/components/schemes';
import { TxRow } from '@/components/TxRow';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, Spinner } from '@/components/ui';
import { signOut, useApi } from '@/lib/api';
import { inr, num } from '@/lib/format';
import { useT } from '@/lib/i18n';

/** Monthly litres ring toward the next milestone. */
function Ring({ progress, children }: { progress: number; children: React.ReactNode }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
        <defs><linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff6a00" /><stop offset="1" stopColor="#ffc21a" /></linearGradient></defs>
        <circle cx="50" cy="50" r={r} fill="none" stroke="#eeece7" strokeWidth="10" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="url(#ring-grad)" strokeWidth="10" strokeLinecap="round" className="transition-[stroke-dashoffset] duration-700 ease-out"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.02, progress))} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** Schemes & Offers entry point: live offers the painter's dealer switched on. */
function SchemesCard() {
  const t = useT();
  const { data } = useApi<{ schemes: PainterScheme[]; activeCount: number }>('/painter/schemes');
  const live = data?.schemes.filter((s) => s.state !== 'ended') ?? [];
  const joined = live.filter((s) => s.joined).length;
  const top = live[0];
  return (
    <Link href="/schemes" className="press relative block overflow-hidden rounded-3xl bg-brand p-5 text-navy shadow-[0_14px_30px_-14px_rgb(255_106_0/0.75)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-navy">
      <span aria-hidden className="absolute -right-3 -top-4 rotate-12 text-8xl opacity-40">{top ? REWARD_ICON[top.rewardType] : '🎁'}</span>
      <div className="relative">
        <div className="flex items-center gap-2">
          <span className="text-lg font-black">{t('home.schemesTitle')}</span>
          {live.length > 0 && <span className="rounded-full bg-navy px-2 py-0.5 font-mono text-xs font-extrabold text-mango">{live.length}</span>}
        </div>
        <p className="mt-1 text-sm font-medium text-navy/80">
          {live.length > 0 ? t('home.schemesLive', { n: live.length }) : t('home.schemesNone')}
          {joined > 0 ? ` · ${t('home.schemesJoined', { n: joined })}` : ''}
        </p>
        {top && <p className="mt-1 truncate text-sm font-semibold">{REWARD_ICON[top.rewardType]} {top.title} · {top.progress.percent}%</p>}
        <span className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-navy px-4 text-sm font-bold text-white">{t('home.schemesCta')} <Icon name="chevron" className="h-4 w-4 text-mango" /></span>
      </div>
    </Link>
  );
}

export default function HomePage() {
  const t = useT();
  const { me } = usePainter();
  if (!me) return <Spinner />;
  const p = me.painter;
  const m = me.month;
  const kyc = { verified: ['ok', t('home.kyc.verified')], pending: ['warn', t('home.kyc.pending')], rejected: ['bad', t('home.kyc.rejected')] } as const;
  const k = me.kawach;
  const kawachActive = ['active', 'renewal_due'].includes(k.state);

  return (
    <div className="space-y-4 p-4">
      <section className="relative overflow-hidden rounded-3xl bg-navy p-5 text-white shadow-[0_18px_40px_-18px_rgb(11_11_15/0.8)]">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-brand" />
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amber-brand/30 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 -left-10 h-40 w-40 rounded-full bg-mango/15 blur-3xl" />
        <div className="relative">
          <h1 className="text-2xl font-black tracking-tight">{t('home.greeting', { name: p.name.split(' ')[0] })}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={kyc[p.kycStatus][0]}>{p.kycStatus === 'verified' ? '✓ ' : ''}{kyc[p.kycStatus][1]}</Badge>
            {p.dealer && <span className="text-sm text-white/75">{t('home.dealer')}: <b className="text-white">{p.dealer.name}</b>, {p.dealer.city}</span>}
          </div>

          <div className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-white/65">{t('home.balance')}</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="bg-brand bg-clip-text font-mono text-5xl font-black tracking-tight text-transparent">{num(p.rewardPoints)}</span>
            <span className="font-extrabold text-mango">{t('common.pts')}</span>
          </div>
          <p className="mt-1 text-xs text-white/65">{t('home.balanceHint')}</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-white/[0.07] px-3 py-2.5 ring-1 ring-white/10">
              <div className="text-[11px] font-semibold text-white/65">{t('home.monthCash')}</div>
              <div className="font-mono text-lg font-extrabold">{inr(m.cashEarned)}</div>
            </div>
            <div className="rounded-2xl bg-white/[0.07] px-3 py-2.5 ring-1 ring-white/10">
              <div className="text-[11px] font-semibold text-white/65">{t('home.lifetimeCash')}</div>
              <div className="font-mono text-lg font-extrabold">{inr(p.lifetimeCashEarned)}</div>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-white/55">{t('home.cashNote')}</p>
        </div>
      </section>

      <SchemesCard />

      <Card className="flex items-center gap-4 p-4">
        <Ring progress={m.milestone.progress}>
          <div><div className="font-mono text-2xl font-black text-navy">{num(Math.round(m.litres))}</div><div className="text-[11px] font-semibold text-slate-500">L</div></div>
        </Ring>
        <div>
          <div className="flex items-center gap-2 font-extrabold text-navy"><span aria-hidden className="grid h-7 w-7 place-items-center rounded-lg bg-amber-brand/15 text-orange-ink"><Icon name="drop" className="h-4 w-4" /></span>{t('home.litres')}</div>
          <p className="mt-1 text-sm text-slate-600">
            {m.milestone.next ? t('home.toNext', { left: num(Math.ceil(m.milestone.next - m.litres)), next: num(m.milestone.next) }) : t('home.allMilestones')}
          </p>
          <p className="mt-1 text-xs text-slate-500">{t('home.scans', { n: num(m.scans) })}</p>
        </div>
      </Card>

      <Link href="/kawach" className={`press flex items-center gap-3 rounded-2xl border-l-4 bg-white p-4 shadow-card ring-1 ring-black/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${kawachActive ? 'border-emerald-500' : 'border-amber-brand'}`}>
        <span aria-hidden className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${kawachActive ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-brand/15 text-orange-ink'}`}><Icon name="shield" className="h-6 w-6" /></span>
        <div className="flex-1">
          <div className="font-extrabold text-navy">{t('kawach.title')}</div>
          <div className="text-sm text-slate-600">
            {k.state === 'active' ? t('kawach.state.active')
              : k.state === 'renewal_due' ? t('kawach.state.renewal_due', { days: k.daysLeft ?? 0 })
              : k.state === 'warning' ? t('kawach.state.warning', { days: k.daysLeft ?? 0 })
              : k.state === 'expired' ? t('kawach.state.expired')
              : k.state === 'pending_submission' || k.state === 'submitted_to_insurer' ? t('kawach.tracker.title')
              : t('home.kawachCta')}
          </div>
          <div className="text-xs font-semibold text-slate-500">{t('kawach.coversOnly')}</div>
        </div>
        <Icon name="chevron" className="h-5 w-5 text-slate-400" />
      </Link>

      <Card>
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="font-extrabold text-navy">{t('home.recent')}</h2>
          <Link href="/activity" className="text-sm font-semibold text-orange-ink">{t('home.seeAll')}</Link>
        </div>
        {me.recentTransactions.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-500">{t('home.noTx')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">{me.recentTransactions.map((tx) => <TxRow key={tx.id} tx={tx} />)}</ul>
        )}
      </Card>

      <section className="relative overflow-hidden rounded-3xl bg-navy p-5 text-white">
        <div aria-hidden className="absolute -right-6 -top-6 grid h-28 w-28 rotate-12 place-items-center rounded-3xl bg-brand text-navy opacity-90"><Icon name="gift" className="h-12 w-12" /></div>
        <div className="relative pr-24">
          <div className="text-lg font-black">{t('home.promoTitle')}</div>
          <p className="mt-1 text-sm text-white/75">{t('home.promoText')}</p>
        </div>
        <Link href="/store" className="press relative mt-4 inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-brand px-5 font-extrabold text-navy focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-mango">{t('home.promoCta')} <Icon name="chevron" className="h-4 w-4" /></Link>
      </section>

      <div className="pt-2 text-center">
        <Button variant="ghost" onClick={signOut} className="text-slate-500">{t('common.signOut')} · {p.phone}</Button>
      </div>
    </div>
  );
}
