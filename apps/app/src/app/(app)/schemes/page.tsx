'use client';

import { useState } from 'react';
import { usePainter } from '@/components/painter';
import { countsText, ProgressBar, REWARD_ICON, SchemeBanner, targetText, type PainterScheme } from '@/components/schemes';
import { Badge, Button, Card, ErrorState, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { date, num } from '@/lib/format';
import { useT, useTx } from '@/lib/i18n';

/** Schemes & Offers: Orion schemes the painter's dealer approved, with opt-in and progress toward the target. */
export default function SchemesPage() {
  const t = useT();
  const { me } = usePainter();
  const { data, error, reload, setData } = useApi<{ schemes: PainterScheme[] }>('/painter/schemes');

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  // /painter/me returns a dealer object with null fields when the painter is not mapped.
  const dealer = me?.painter.dealer?.id ? me.painter.dealer : null;

  const replace = (s: PainterScheme) => setData({ schemes: data.schemes.map((x) => (x.id === s.id ? s : x)) });

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="page-title">{t('schemes.title')}</h1>
        {dealer && <p className="text-sm text-slate-600">{t('schemes.subtitle', { dealer: dealer.name })}</p>}
      </div>
      {data.schemes.length === 0 ? (
        <Card className="p-6 text-center">
          <div aria-hidden className="text-5xl">🎁</div>
          <p className="mt-2 text-sm text-slate-600">{me && !dealer ? t('schemes.noDealer') : t('schemes.empty')}</p>
        </Card>
      ) : (
        data.schemes.map((s) => <SchemeCard key={s.id} scheme={s} onChange={replace} />)
      )}
    </div>
  );
}

function SchemeCard({ scheme: s, onChange }: { scheme: PainterScheme; onChange: (s: PainterScheme) => void }) {
  const t = useT();
  const tr = useTx();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ended = s.state === 'ended';
  const p = s.progress;
  const unit = t(p.unit === 'L' ? 'schemes.unit.L' : 'schemes.unit.Pts');
  const counts = countsText(s);

  async function join() {
    setBusy(true);
    try {
      const r = await api<{ scheme: PainterScheme }>(`/painter/schemes/${s.id}/join`, { method: 'POST' });
      onChange(r.scheme);
      toast(t('schemes.joinedToast', { title: s.title }));
    } catch (e) {
      toast(e instanceof ApiError && e.code !== 'offline' ? e.message : t('common.offline'), 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={`overflow-hidden ${ended ? 'opacity-75' : ''}`}>
      <SchemeBanner scheme={s} className="h-40">
        <div className="flex items-center gap-2">
          <Badge tone={ended ? 'neutral' : s.state === 'upcoming' ? 'info' : 'ok'}>
            {ended ? t('schemes.state.ended') : s.state === 'upcoming' ? t('schemes.state.upcoming', { date: date(s.startDate) }) : `● ${t('schemes.state.active')}`}
          </Badge>
          <span className="text-xs font-semibold text-white/90">{REWARD_ICON[s.rewardType]} {tr(`schemes.rewardType.${s.rewardType}`, s.rewardType)}</span>
        </div>
        <h2 className="mt-1 text-lg font-extrabold leading-tight drop-shadow">{s.title}</h2>
      </SchemeBanner>

      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-mango/15 px-3 py-2">
            <div className="text-[11px] font-semibold text-slate-500">{t('schemes.reward')}</div>
            <div className="text-sm font-bold text-navy">{s.rewardDescription}</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-3 py-2">
            <div className="text-[11px] font-semibold text-slate-500">{t('schemes.target')}</div>
            <div className="font-mono text-sm font-bold text-navy">{targetText(s)}</div>
            <div className="text-[11px] text-slate-500">{t('schemes.dates', { start: date(s.startDate), end: date(s.endDate) })}</div>
          </div>
        </div>

        <p className={`rounded-xl px-3 py-2 text-xs ${counts ? 'bg-amber-50 font-semibold text-navy ring-1 ring-amber-200' : 'bg-slate-50 text-slate-600'}`}>
          {counts ? t('schemes.counts', { products: counts }) : t('schemes.countsAll')}
        </p>

        <div>
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <span className="font-semibold text-navy">{t('schemes.progress', { value: num(p.value), target: num(p.target), unit })}</span>
            <span className="font-mono font-bold text-orange-ink">{p.percent}%</span>
          </div>
          <ProgressBar percent={p.percent} achieved={p.achieved} />
          <p className={`mt-1.5 text-xs ${p.achieved ? 'font-semibold text-emerald-700' : 'text-slate-500'}`}>
            {p.achieved ? `🎉 ${t('schemes.achieved')}` : `${t('schemes.remaining', { left: num(p.remaining), unit })} · ${t('schemes.progressNote', { start: date(s.startDate), end: date(s.endDate) })}`}
          </p>
        </div>

        {s.minKycVerified && <Badge tone="warn">{t('schemes.kycOnly')}</Badge>}

        {open && s.description && <p className="whitespace-pre-line text-sm text-slate-600">{s.description}</p>}

        <div className="flex items-center gap-2">
          {s.joined ? (
            <span className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-50 font-bold text-emerald-700 ring-1 ring-emerald-200">✓ {t('schemes.joined')}</span>
          ) : !ended ? (
            <Button block className="flex-1" disabled={busy || !s.canJoin} onClick={join}>{t('schemes.join')}</Button>
          ) : null}
          {s.description && (
            <Button variant="ghost" onClick={() => setOpen((o) => !o)} className="shrink-0 text-sm">{open ? t('schemes.hideDetails') : t('schemes.details')}</Button>
          )}
        </div>
        {!s.joined && !ended && s.blockers.length > 0 && <p className="text-xs font-semibold text-rose-700">{s.blockers[0].message}</p>}
      </div>
    </Card>
  );
}
