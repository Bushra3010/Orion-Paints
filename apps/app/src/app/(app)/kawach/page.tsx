'use client';

import { useState, type FormEvent } from 'react';
import { usePainter } from '@/components/painter';
import { Badge, Button, Card, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { date, inr, num } from '@/lib/format';
import { useT, useTx } from '@/lib/i18n';
import type { KawachMember, KawachPolicy, KawachView } from '@/lib/types';

const DEFAULT_LIMITS = { maxSpouses: 1, maxChildren: 4, maxChildAgeYears: 25 };

/**
 * PRD §4.3.4 Orion Suraksha Kawach, Group Health Insurance (GHI) family floater: digital protection card, status-driven screen, shortfall calculator,
 * enrol / renew with points (nominee + family members), policy PDF download and auto-renew.
 */
export default function KawachPage() {
  const t = useT();
  const tr = useTx();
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
        <h1 className="page-title">{t('kawach.title')}</h1>
        <p className="text-sm text-slate-600">{t('kawach.tagline')}</p>
      </div>

      {showCard && k.policy && <ProtectionCard policy={k.policy} state={k.state} daysLeft={k.daysLeft} helpline={k.settings.helpline} name={me.painter.name} />}

      {showCard && k.policy?.hasDocument && (
        <a href={`/bff/api/painter/kawach/${k.policy.id}/document`} download
          className="press flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-navy px-5 font-bold text-white shadow-[0_8px_20px_-10px_rgb(11_11_15/0.7)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand">
          <span aria-hidden className="text-mango">⬇</span> {t('kawach.download')}
        </a>
      )}

      {showCard && k.policy && k.state !== 'expired' && !inProgress && (
        <Card className="flex items-center justify-between gap-3 p-4">
          <div>
            <div className="font-semibold text-navy">{t('kawach.autoRenew')}</div>
            <div className="text-xs text-slate-500">{t('kawach.autoRenewHint', { cost: num(cost) })}</div>
          </div>
          <button role="switch" aria-checked={k.policy.autoRenew} aria-label={t('kawach.autoRenew')} onClick={() => toggleAutoRenew(!k.policy!.autoRenew)}
            className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${k.policy.autoRenew ? 'bg-ok' : 'bg-slate-300'}`}>
            <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${k.policy.autoRenew ? 'left-7' : 'left-1'}`} />
          </button>
        </Card>
      )}

      {inProgress && k.application && <Tracker app={k.application} />}

      {!showCard && !inProgress && (
        <section className="relative overflow-hidden rounded-3xl bg-navy p-5 text-white shadow-[0_18px_40px_-18px_rgb(11_11_15/0.8)]">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-brand" />
          <div aria-hidden className="pointer-events-none absolute -right-14 -top-14 h-44 w-44 rounded-full bg-amber-brand/30 blur-3xl" />
          <div className="relative grid h-14 w-14 place-items-center rounded-2xl bg-brand text-3xl" aria-hidden>🛡️</div>
          <div className="relative mt-3 text-xs font-bold uppercase tracking-wide text-mango">{t('kawach.plan')}</div>
          <div className="relative mt-1 text-sm font-semibold text-white/70">{t('kawach.coverage')}</div>
          <div className="relative font-mono text-4xl font-black tracking-tight text-mango">{inr(k.settings.coverageAmount)}</div>
          <div className="relative mt-1 text-white/80">{t('kawach.cost', { cost: num(cost) })}</div>
          <div className="relative mt-3"><Badge tone="warn">{t('kawach.state.not_enrolled')}</Badge></div>
        </section>
      )}

      {k.lastCancelled && !inProgress && (
        <p className="rounded-2xl bg-slate-100 p-3 text-sm text-slate-700">{t('kawach.cancelled', { reason: k.lastCancelled.cancelReason ?? '—' })}</p>
      )}

      {!inProgress && (k.state === 'not_enrolled' || k.state === 'renewal_due' || k.state === 'warning' || k.state === 'expired') && (
        <Card className="space-y-3 p-4">
          {k.shortfall > 0 && (
            <div>
              <div className="font-bold text-bad">{t('kawach.shortTitle', { n: num(k.shortfall) })}</div>
              <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={cost} aria-valuenow={k.balance}>
                <div className="h-full rounded-full bg-gradient-to-r from-amber-brand to-mango" style={{ width: `${Math.min(100, (k.balance / cost) * 100)}%` }} />
              </div>
              <div className="mt-1 text-xs text-slate-500">{t('kawach.progress', { have: num(k.balance), cost: num(cost) })}</div>
              {k.bucketsNeeded > 0 && <p className="mt-2 text-sm text-slate-700">🪣 {t('kawach.shortBuckets', { n: num(k.bucketsNeeded) })}</p>}
            </div>
          )}
          {hardBlock && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">{tr(`kawach.blocked.${hardBlock.code}`, hardBlock.message)}</p>}
          <Button block disabled={!k.canApply} onClick={() => setApplying(true)}>
            🛡️ {renewing ? t('kawach.renew', { cost: num(cost) }) : t('kawach.enroll', { cost: num(cost) })}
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
        members={k.savedMembers ?? []} limits={k.memberLimits ?? DEFAULT_LIMITS}
        onDone={(view) => { setApplying(false); setData(view); reloadMe(); toast(t('kawach.applied', { cost: num(cost) })); }} />
    </div>
  );
}

function ProtectionCard({ policy, state, daysLeft, helpline, name }: { policy: KawachPolicy; state: string; daysLeft: number | null; helpline: string; name: string }) {
  const t = useT();
  const tr = useTx();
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
      <div className="mt-0.5 text-[11px] font-semibold text-white/80">{t('kawach.plan')}</div>
      <div className="mt-3 text-lg font-bold">{name}</div>
      <div className="mt-1 font-mono text-3xl font-extrabold">{inr(policy.coverageAmount)}</div>
      <div className="text-xs text-white/70">{t('kawach.coverage')}</div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div><dt className="text-[11px] text-white/70">{t('kawach.member')}</dt><dd className="font-mono font-semibold">{policy.cardMemberId}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.policy')}</dt><dd className="break-all font-mono font-semibold">{policy.policyNumber}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.start')}</dt><dd className="font-semibold">{date(policy.issuedDate)}</dd></div>
        <div><dt className="text-[11px] text-white/70">{t('kawach.renewal')}</dt><dd className="font-semibold">{date(policy.expiryDate)}</dd></div>
        <div className="col-span-2"><dt className="text-[11px] text-white/70">{t('kawach.family')}</dt><dd className="font-semibold">
          {[t('kawach.familySelf'), ...(policy.members ?? []).map((m) => `${m.name} (${tr(`kawach.relation.${m.relation}`, m.relation)})`)].join(' · ')}
        </dd></div>
        <div className="col-span-2"><dt className="text-[11px] text-white/70">{t('kawach.nominee')}</dt><dd className="font-semibold">{policy.nominee?.name} ({policy.nominee?.relation})</dd></div>
      </dl>
      <div className="mt-3 border-t border-white/20 pt-2 text-xs text-white/80">{t('kawach.helpline')}: <b className="font-mono">{helpline}</b></div>
    </section>
  );
}

function Tracker({ app }: { app: KawachPolicy }) {
  const t = useT();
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
              {s.done && s.at && <div className="text-xs text-slate-500">{date(s.at)}</div>}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-2 rounded-xl bg-sky-50 p-3 text-sm text-sky-800">{t('kawach.tracker.note')}</p>
    </Card>
  );
}

type Limits = { maxSpouses: number; maxChildren: number; maxChildAgeYears: number };
const RELATIONS = ['spouse', 'son', 'daughter'] as const;
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function ApplySheet({ open, onClose, cost, nominee, members, limits, onDone }: {
  open: boolean; onClose: () => void; cost: number; nominee: { name: string; relation: string; phone: string } | null;
  members: KawachMember[]; limits: Limits; onDone: (v: KawachView) => void;
}) {
  const t = useT();
  const [f, setF] = useState({ name: nominee?.name ?? '', relation: nominee?.relation ?? '', phone: nominee?.phone ?? '' });
  const [family, setFamily] = useState<KawachMember[]>(members);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const spouses = family.filter((m) => m.relation === 'spouse').length;
  const children = family.length - spouses;
  const canAdd = spouses < limits.maxSpouses || children < limits.maxChildren;
  const full = (r: KawachMember['relation'], self?: KawachMember) =>
    r === 'spouse' ? spouses - (self?.relation === 'spouse' ? 1 : 0) >= limits.maxSpouses
      : children - (self && self.relation !== 'spouse' ? 1 : 0) >= limits.maxChildren;
  const setMember = (i: number, patch: Partial<KawachMember>) => setFamily((list) => list.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const addMember = () => setFamily((list) => [...list, { name: '', relation: spouses < limits.maxSpouses ? 'spouse' : 'son', dob: '' }]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = { nominee: f, members: family.map((m) => ({ ...m, name: m.name.trim() })) };
      const r = await api<{ kawach: KawachView }>('/painter/kawach/apply', { method: 'POST', body });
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
    <Sheet open={open} onClose={onClose} title={t('kawach.applyTitle')} footer={
      <Button block type="submit" form="kawach-apply" disabled={busy}>{t('kawach.confirm', { cost: num(cost) })}</Button>
    }>
      <form id="kawach-apply" onSubmit={submit} className="space-y-3">
        <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-800">
          <b>{t('kawach.plan')}</b><br />
          {t('kawach.familyHint', { children: limits.maxChildren, age: limits.maxChildAgeYears })}
        </p>

        <h3 className="font-bold text-navy">{t('kawach.familyTitle')}</h3>
        {family.length === 0 && <p className="text-sm text-slate-500">{t('kawach.familyNone')}</p>}
        {family.map((m, i) => (
          <fieldset key={i} className="space-y-2 rounded-2xl border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700">{i + 1}.</span>
              <button type="button" className="text-sm font-semibold text-bad" onClick={() => setFamily((list) => list.filter((_, j) => j !== i))}>
                {t('kawach.familyRemove')}
              </button>
            </div>
            <Field label={t('kawach.familyName')}>
              <Input required minLength={2} maxLength={100} value={m.name} onChange={(e) => setMember(i, { name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('kawach.familyRelation')}>
                <select value={m.relation} onChange={(e) => setMember(i, { relation: e.target.value as KawachMember['relation'] })}
                  className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-base text-ink focus:border-amber-brand focus:outline-none">
                  {RELATIONS.map((r) => (
                    <option key={r} value={r} disabled={r !== m.relation && full(r, m)}>{t(`kawach.relation.${r}`)}</option>
                  ))}
                </select>
              </Field>
              <Field label={t('kawach.familyDob')}>
                <Input required type="date" max={todayLocal()} value={m.dob} onChange={(e) => setMember(i, { dob: e.target.value })} />
              </Field>
            </div>
          </fieldset>
        ))}
        <Button type="button" variant="outline" block disabled={!canAdd} onClick={addMember}>{t('kawach.familyAdd')}</Button>
        {!canAdd && <p className="text-xs text-slate-500">{t('kawach.familyLimit', { spouses: limits.maxSpouses, children: limits.maxChildren })}</p>}

        <h3 className="pt-2 font-bold text-navy">{t('kawach.nomineeTitle')}</h3>
        <Field label={t('kawach.nomineeName')}><Input required minLength={2} value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
        <Field label={t('kawach.nomineeRelation')}><Input required minLength={2} value={f.relation} onChange={(e) => setF((x) => ({ ...x, relation: e.target.value }))} /></Field>
        <Field label={t('kawach.nomineePhone')}><Input required type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))} className="font-mono" /></Field>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
      </form>
    </Sheet>
  );
}
