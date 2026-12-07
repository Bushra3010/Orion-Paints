'use client';

import { useState } from 'react';
import { countsText, REWARD_ICON, SchemeBanner, targetText, type DealerScheme } from '@/components/schemes';
import { Badge, Button, Card, ErrorState, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { date, dateTime, num } from '@/lib/format';

interface ListResponse { pending: DealerScheme[]; decided: DealerScheme[]; pendingCount: number; paintersMapped: number }
type Decision = { scheme: DealerScheme; action: 'approve' | 'decline' } | null;

const REWARD: Record<string, string> = { trip: 'Trip', gift: 'Special gift', tools: 'Tools', other: 'Offer' };

/** Painter schemes from Orion HQ: approve to switch a scheme on for your painters, or decline it. */
export default function DealerSchemesPage() {
  const { data, error, reload } = useApi<ListResponse>('/dealer/schemes');
  const [decision, setDecision] = useState<Decision>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  function ask(scheme: DealerScheme, action: 'approve' | 'decline') {
    setNote('');
    setDecision({ scheme, action });
  }

  async function submit() {
    if (!decision) return;
    setBusy(true);
    try {
      await api(`/dealer/schemes/${decision.scheme.id}/${decision.action}`, { method: 'POST', body: { note: note.trim() || null } });
      toast(decision.action === 'approve' ? `${decision.scheme.title} is now live for your painters` : `${decision.scheme.title} declined`);
      setDecision(null);
      reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not save your decision', 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="page-title">Painter schemes</h1>
        <p className="text-sm text-slate-600">Offers from Orion HQ for your painters. Your {num(data.paintersMapped)} painters see a scheme only after you approve it.</p>
      </div>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-bold text-navy">
          Awaiting your decision {data.pendingCount > 0 && <span className="rounded-full bg-bad px-2 py-0.5 font-mono text-xs text-white">{data.pendingCount}</span>}
        </h2>
        {data.pending.length === 0 ? (
          <Card className="p-5 text-center text-sm text-slate-500">You are all caught up. New schemes from Orion will appear here.</Card>
        ) : data.pending.map((s) => (
          <Card key={s.id} className="overflow-hidden">
            <SchemeBanner scheme={s} className="h-32">
              <div className="text-xs font-semibold text-white/90">{REWARD_ICON[s.rewardType]} {REWARD[s.rewardType]} · {s.state === 'upcoming' ? `starts ${date(s.startDate)}` : 'live now'}</div>
              <div className="text-lg font-extrabold leading-tight drop-shadow">{s.title}</div>
            </SchemeBanner>
            <div className="space-y-3 p-4">
              <SchemeFacts s={s} />
              {s.description && <p className="whitespace-pre-line text-sm text-slate-600">{s.description}</p>}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => ask(s, 'decline')}>Decline</Button>
                <Button onClick={() => ask(s, 'approve')}>Approve</Button>
              </div>
            </div>
          </Card>
        ))}
      </section>

      {data.decided.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-extrabold text-navy">History</h2>
          <Card>
            <ul className="divide-y divide-slate-100">
              {data.decided.map((s) => {
                const ended = s.state === 'ended';
                return (
                  <li key={s.id} className="flex gap-3 px-4 py-3">
                    <SchemeBanner scheme={s} className="h-14 w-14 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold leading-tight text-navy">{s.title}</span>
                        <Badge tone={s.decision === 'approved' ? 'ok' : s.decision === 'declined' ? 'bad' : 'neutral'}>
                          {s.decision === 'pending' ? 'Missed' : s.decision === 'approved' ? 'Approved' : 'Declined'}
                        </Badge>
                      </div>
                      <div className="text-xs text-slate-500">
                        {targetText(s)} · {date(s.startDate)} – {date(s.endDate)}{ended ? ' · ended' : ''}
                      </div>
                      {countsText(s) && <div className="text-xs text-slate-500">Counts: {countsText(s)}</div>}
                      <div className="text-xs text-slate-600">
                        {s.decision === 'approved' && <><b>{num(s.paintersJoined)}</b> of your painters joined · </>}
                        {s.decidedAt ? `decided ${dateTime(s.decidedAt)}` : 'no decision made'}
                      </div>
                      {s.note && <p className="mt-0.5 text-xs italic text-slate-500">“{s.note}”</p>}
                      {!ended && (
                        <button className="mt-1 text-xs font-semibold text-orange-ink" onClick={() => ask(s, s.decision === 'approved' ? 'decline' : 'approve')}>
                          {s.decision === 'approved' ? 'Switch off for my painters' : 'Approve instead'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      )}

      <Sheet open={Boolean(decision)} onClose={() => setDecision(null)}
        title={decision?.action === 'approve' ? 'Approve scheme?' : 'Decline scheme?'}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => setDecision(null)}>Cancel</Button>
            <Button variant={decision?.action === 'approve' ? 'primary' : 'danger'} disabled={busy} onClick={submit}>
              {busy ? 'Saving…' : decision?.action === 'approve' ? 'Approve' : 'Decline'}
            </Button>
          </div>
        }>
        {decision && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              {decision.action === 'approve'
                ? <>All your painters will see <b>{decision.scheme.title}</b> in their app and can join it.</>
                : <>Your painters will not see <b>{decision.scheme.title}</b>.{decision.scheme.decision === 'approved' ? ' Painters who already joined lose access to it.' : ''}</>}
            </p>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Note for Orion HQ (optional)</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3}
                className="w-full rounded-xl border-2 border-slate-300 px-3.5 py-2 text-base focus:border-amber-brand focus:outline-none" />
            </label>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function SchemeFacts({ s }: { s: DealerScheme }) {
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm">
      <div className="col-span-2 rounded-xl bg-mango/15 px-3 py-2"><dt className="text-[11px] font-semibold text-slate-500">Painters win</dt><dd className="font-bold text-navy">{s.rewardDescription}</dd></div>
      <div className="rounded-xl bg-slate-50 px-3 py-2"><dt className="text-[11px] font-semibold text-slate-500">Target per painter</dt><dd className="font-mono font-bold text-navy">{targetText(s)}</dd></div>
      <div className="rounded-xl bg-slate-50 px-3 py-2"><dt className="text-[11px] font-semibold text-slate-500">Dates</dt><dd className="font-semibold text-navy">{date(s.startDate)} – {date(s.endDate)}</dd></div>
      <div className="col-span-2 rounded-xl bg-slate-50 px-3 py-2"><dt className="text-[11px] font-semibold text-slate-500">Counts</dt><dd className="font-semibold text-navy">{countsText(s) ?? 'All Orion products'}</dd></div>
      {s.minKycVerified && <div className="col-span-2"><Badge tone="warn">KYC-verified painters only</Badge></div>}
    </dl>
  );
}
