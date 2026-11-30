'use client';

import { useState, type FormEvent } from 'react';
import { usePainter } from '@/components/painter';
import { Badge, Button, Card, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { date, inr, num } from '@/lib/format';
import { useLang, useT, useTx } from '@/lib/i18n';
import type { KawachPolicy, KawachView } from '@/lib/types';

/**
 * PRD §4.3.4 Orion Suraksha Kawach: digital protection card, status-driven screen, shortfall calculator,
 * enrol / renew with points, policy PDF download and auto-renew.
 */
export default function KawachPage() {
  const t = useT();
  const tr = useTx();
  const { lang } = useLang();
  const { me, reload: reloadMe } = usePainter();
  const { data: k, error, reload, setData } = useApi<KawachView>('/painter/kawach');
  const [applying, setApplying] = useState(false);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!k || !me) return <Spinner />;

  const cost = k.settings.annualPointsCost;
  const inProgress = k.state === 'pending_submission' || k.state === 'submitted_to_insurer';
  const showCard = k.policy && !['not_enrolled'].includes(k.state);
  const renewing = Boolean(k.policy);
  const hardBlock = k.blockers.find((b) => b.code !== 'insufficient_points');

  async function toggleAutoRenew(on: boolean) {
    try {
      await api('/painter/kawach/auto-renew', { method: 'PATCH', body: { autoRenew: on } });
      setData((d) => (d && d.policy ? { ...d, policy: { ...d.policy, autoRenew: on } } : d));
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-xl font-extrabold text-navy">{t('kawach.title')}</h1>
        <p className="text-sm text-slate-600">{t('kawach.tagline')}</p>
      </div>

      {showCard && k.policy && <ProtectionCard policy={k.policy} state={k.state} daysLeft={k.daysLeft} helpline={k.settings.helpline} name={me.painter.name} />}

      {showCard && k.policy?.hasDocument && (
        <a href={`/bff/api/painter/kawach/${k.policy.id}/document`} download
          className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-navy px-5 font-bold text-white active:bg-navy-2">
          ⬇ {t('kawach.download')}
        </a>
      )}

      {showCard && k.policy && k.state !== 'expired' && !inProgress && (
        <Card className="flex items-center justify-between gap-3 p-4">
          <div>
            <div className="font-semibold text-navy">{t('kawach.autoRenew')}</div>
            <div className="text-xs text-slate-500">{t('kawach.autoRenewHint', { cost: num(cost, lang) })}</div>
          </div>
          <button role="switch" aria-checked={k.policy.autoRenew} aria-label={t('kawach.autoRenew')} onClick={() => toggleAutoRenew(!k.policy!.autoRenew)}
            className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${k.policy.autoRenew ? 'bg-ok' : 'bg-slate-300'}`}>
            <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${k.policy.autoRenew ? 'left-7' : 'left-1'}`} />
          </button>
        </Card>
      )}

      {inProgress && k.application && <Tracker app={k.application} />}

      {!showCard && !inProgress && (
        <section className="rounded-3xl bg-navy p-5 text-white">
          <div className="text-5xl" aria-hidden>🛡️</div>
          <div className="mt-2 text-sm font-semibold text-white/70">{t('kawach.coverage')}</div>
          <div className="font-mono text-3xl font-extrabold text-mango">{inr(k.settings.coverageAmount, lang)}</div>
          <div className="mt-1 text-white/80">{t('kawach.cost', { cost: num(cost, lang) })}</div>
          <div className="mt-3"><Badge tone="warn">{t('kawach.state.not_enrolled')}</Badge></div>
        </section>
      )}

      {k.lastCancelled && !inProgress && (
        <p className="rounded-2xl bg-slate-100 p-3 text-sm text-slate-700">{t('kawach.cancelled', { reason: k.lastCancelled.cancelReason ?? '—' })}</p>
      )}

      {!inProgress && (k.state === 'not_enrolled' || k.state === 'renewal_due' || k.state === 'warning' || k.state === 'expired') && (
        <Card className="space-y-3 p-4">
          {k.shortfall > 0 && (
            <div>
              <div className="font-bold text-bad">{t('kawach.shortTitle', { n: num(k.shortfall, lang) })}</div>
              <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={cost} aria-valuenow={k.balance}>
                <div className="h-full rounded-full bg-amber-brand" style={{ width: `${Math.min(100, (k.balance / cost) * 100)}%` }} />
              </div>
              <div className="mt-1 text-xs text-slate-500">{t('kawach.progress', { have: num(k.balance, lang), cost: num(cost, lang) })}</div>
              {k.bucketsNeeded > 0 && <p className="mt-2 text-sm text-slate-700">🪣 {t('kawach.shortBuckets', { n: num(k.bucketsNeeded, lang) })}</p>}
            </div>
          )}
          {hardBlock && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">{tr(`kawach.blocked.${hardBlock.code}`, hardBlock.message)}</p>}
          <Button block disabled={!k.canApply} onClick={() => setApplying(true)}>
            🛡️ {renewing ? t('kawach.renew', { cost: num(cost, lang) }) : t('kawach.enroll', { cost: num(cost, lang) })}
          </Button>
        </Card>
      )}

      <Card className="flex items-center justify-between p-4">
        <div>
          <div className="text-xs font-semibold text-slate-500">{t('kawach.helpline')}</div>
          <div className="font-mono text-lg font-bold text-navy">{k.settings.helpline}</div>
        </div>
        <a href={`tel:${k.settings.helpline.replace(/[^0-9A-Z]/gi, '')}`} className="grid h-12 w-12 place-items-center rounded-full bg-ok text-xl text-white" aria-label={t('kawach.helpline')}>📞</a>
      </Card>

      <ApplySheet open={applying} onClose={() => setApplying(false)} cost={cost} nominee={k.savedNominee}
        onDone={(view) => { setApplying(false); setData(view); reloadMe(); toast(t('kawach.applied', { cost: num(cost, lang) })); }} />
    </div>
  );
}

function ProtectionCard({ policy, state, daysLeft, helpline, name }: { policy: KawachPolicy; state: string; daysLeft: number | null; helpline: string; name: string }) {
  const t = useT();
  const { lang } = useLang();
  const expired = state === 'expired';
  const tone = expired ? 'from-slate-600 to-slate-800' : state === 'warning' ? 'from-amber-600 to-amber-800' : 'from-emerald-600 to-teal-800';
  const label = state === 'active' ? t('kawach.state.active')
    : state === 'renewal_due' ? t('kawach.state.renewal_due', { days: daysLeft ?? 0 })
    : state === 'warning' ? t('kawach.state.warning', { days: daysLeft ?? 0 })
    : expired ? t('kawach.state.expired') : t('kawach.state.active');
  return (
    <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${tone} p-5 text-white shadow-lg`} aria-label={t('kawach.title')}>
      <div className="absolute -right-6 -top-6 text-[120px] leading-none opacity-15" aria-hidden>🛡️</div>
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold uppercase tracking-[0.16em] text-white/80">Orion Suraksha Kawach</div>
        <span className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-bold">{expired ? '✕' : '✓'} {label}</span>
      </div>
      <div className="mt-3 text-lg font-bold">{name}</div>
      <div className="mt-1 font-mono text-3xl font-extrabold">{inr(policy.coverageAmount, lang)}</div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div><dt className="text-[11px] text-white/70">{t('kawach.member')}</dt><dd className="font-mono font-semibold">{policy.cardMemberId}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.policy')}</dt><dd className="break-all font-mono font-semibold">{policy.policyNumber}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.start')}</dt><dd className="font-semibold">{date(policy.issuedDate, lang)}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.renewal')}</dt><dd className="font-semibold">{date(policy.expiryDate, lang)}</dd></div>
        <div className="col-span-2"><dt className="text-[11px] text-white/70">{t('kawach.nominee')}</dt><dd className="font-semibold">{policy.nominee?.name} ({policy.nominee?.relation})</dd></div>
      </dl>
      <div className="mt-3 border-t border-white/20 pt-2 text-xs text-white/80">{t('kawach.helpline')}: <b className="font-mono">{helpline}</b></div>
    </section>
  );
}

function Tracker({ app }: { app: KawachPolicy }) {
  const t = useT();
  const { lang } = useLang();
  const steps = [
    { label: t('kawach.tracker.applied'), done: true, at: app.requestDate },
    { label: t('kawach.tracker.forwarded'), done: app.status === 'submitted_to_insurer', at: app.forwardedDate },
    { label: t('kawach.tracker.issued'), done: false, at: null },
  ];
  return (
    <Card className="p-4">
      <div className="font-bold text-navy">⏳ {t('kawach.tracker.title')}</div>
      <ol className="mt-3">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className={`grid h-7 w-7 place-items-center rounded-full text-sm font-bold ${s.done ? 'bg-ok text-white' : i === steps.findIndex((x) => !x.done) ? 'animate-pulse bg-mango text-navy' : 'bg-slate-200 text-slate-400'}`}>{s.done ? '✓' : i + 1}</span>
              {i < steps.length - 1 && <span className={`h-7 w-0.5 ${s.done ? 'bg-ok' : 'bg-slate-200'}`} />}
            </div>
            <div className="pb-2">
              <div className={s.done ? 'font-semibold text-navy' : 'text-slate-500'}>{s.label}</div>
              {s.done && s.at && <div className="text-xs text-slate-500">{date(s.at, lang)}</div>}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-2 rounded-xl bg-sky-50 p-3 text-sm text-sky-800">{t('kawach.tracker.note')}</p>
    </Card>
  );
}

function ApplySheet({ open, onClose, cost, nominee, onDone }: {
  open: boolean; onClose: () => void; cost: number; nominee: { name: string; relation: string; phone: string } | null; onDone: (v: KawachView) => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const [f, setF] = useState({ name: nominee?.name ?? '', relation: nominee?.relation ?? '', phone: nominee?.phone ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ kawach: KawachView }>('/painter/kawach/apply', { method: 'POST', body: { nominee: f } });
      onDone(r.kawach);
    } catch (err) {
      const ae = err as ApiError;
      setError(ae.code === 'offline' ? t('common.offline') : ae.code === 'validation_error'
        ? ((ae.details as { message: string }[] | undefined)?.map((d) => d.message).join(', ') ?? ae.message) : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('kawach.nomineeTitle')} footer={
      <Button block type="submit" form="kawach-apply" disabled={busy}>{t('kawach.confirm', { cost: num(cost, lang) })}</Button>
    }>
      <form id="kawach-apply" onSubmit={submit} className="space-y-3">
        <Field label={t('kawach.nomineeName')}><Input required minLength={2} value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
        <Field label={t('kawach.nomineeRelation')}><Input required minLength={2} value={f.relation} onChange={(e) => setF((x) => ({ ...x, relation: e.target.value }))} /></Field>
        <Field label={t('kawach.nomineePhone')}><Input required type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))} className="font-mono" /></Field>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
      </form>
    </Sheet>
  );
}
