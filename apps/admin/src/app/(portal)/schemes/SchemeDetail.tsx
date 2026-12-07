'use client';

import { useEffect, useState } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, buttonClass, Empty, Kpi, Modal, Spinner, Tabs, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatNum } from '@/lib/format';
import { DECISION_TONE, productsLabel, REWARD_ICON, REWARD_LABEL, regionsLabel, SchemeBanner, STATE_TONE, targetLabel, type SchemeDetailData } from './shared';

export function SchemeDetail({ id, onClose, reloadKey }: { id: string; onClose: () => void; reloadKey: number }) {
  const can = useCan();
  const [d, setD] = useState<SchemeDetailData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'participants' | 'dealers'>('participants');

  useEffect(() => {
    api<SchemeDetailData>(`/admin/schemes/${id}`).then(setD, (e: Error) => setError(e.message));
  }, [id, reloadKey]);

  const s = d?.scheme;
  return (
    <Modal open wide title={s?.title ?? 'Scheme'} onClose={onClose}>
      {error && <Alert>{error}</Alert>}
      {!d || !s ? (!error && <Spinner />) : (
        <div className="space-y-4">
          <SchemeBanner scheme={s} big className="h-40 rounded-lg" />
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATE_TONE[s.state]}>{s.state}</Badge>
            <Badge tone="info">{REWARD_ICON[s.rewardType]} {REWARD_LABEL[s.rewardType]}</Badge>
            {s.minKycVerified && <Badge tone="warn">KYC-verified painters only</Badge>}
            <span className="text-xs text-slate-500">
              {s.publishedAt ? `Published ${formatDateTime(s.publishedAt)}` : 'Not published yet'}
              {s.closedAt ? ` · closed ${formatDateTime(s.closedAt)}` : ''}{s.createdByName ? ` · created by ${s.createdByName}` : ''}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-slate-500">Reward</dt><dd className="font-medium text-navy">{s.rewardDescription}</dd></div>
            <div><dt className="text-xs text-slate-500">Target</dt><dd className="font-mono font-semibold">{targetLabel(s)}</dd></div>
            <div><dt className="text-xs text-slate-500">Window</dt><dd>{formatDate(s.startDate)} – {formatDate(s.endDate)}</dd></div>
            <div><dt className="text-xs text-slate-500">Eligible</dt><dd>{regionsLabel(s.eligibleRegions)}</dd></div>
            <div className="col-span-2 sm:col-span-4">
              <dt className="text-xs text-slate-500">Counts{s.products?.length ? ` (${s.products.length} product${s.products.length === 1 ? '' : 's'})` : ''}</dt>
              <dd className={s.products?.length ? 'font-medium text-navy' : 'text-slate-600'}>
                {s.products?.length ? productsLabel(s.products) : 'All products — every valid coupon scan counts'}
              </dd>
            </div>
          </dl>
          {s.description && <p className="whitespace-pre-line text-sm text-slate-600">{s.description}</p>}

          {s.status === 'draft' ? (
            <Alert tone="warn">Draft — dealers and painters cannot see this scheme until it is published.</Alert>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Kpi label="Dealers approved" value={formatNum(d.stats.dealersApproved)} sub={`${formatNum(d.stats.dealersPending)} pending · ${formatNum(d.stats.dealersDeclined)} declined`} />
                <Kpi label="Participants" value={formatNum(d.stats.participants)} />
                <Kpi label="Target reached" value={formatNum(d.stats.achievers)} accent={d.stats.achievers > 0} />
                <Kpi label="Approval rate" value={d.dealers.length ? `${Math.round((d.stats.dealersApproved / d.dealers.length) * 100)}%` : '—'} sub={`of ${formatNum(d.dealers.length)} dealers`} />
              </div>

              <div className="flex items-end justify-between gap-2">
                <Tabs value={tab} onChange={setTab} tabs={[
                  { value: 'participants', label: `Participants (${d.participants.length})` },
                  { value: 'dealers', label: `Dealer approvals (${d.dealers.length})` },
                ]} />
                {can('schemes', 'export') && (
                  <a className={buttonClass('secondary', 'sm', 'mb-1')} href={`/bff/api/admin/schemes/${s.id}/export`} download>⬇ Participants CSV</a>
                )}
              </div>

              {tab === 'participants' && (d.participants.length === 0 ? <Empty>No painter has joined yet.</Empty> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50"><tr>
                      <th className={th}>Painter</th><th className={th}>Dealer</th><th className={th}>Joined</th>
                      <th className={`${th} min-w-48`}>Progress</th><th className={th} />
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.participants.map((p) => (
                        <tr key={p.painterId}>
                          <td className={td}><div className="font-medium text-navy">{p.name}</div><div className="font-mono text-xs text-slate-500">{p.phone} · {p.city}</div></td>
                          <td className={`${td} text-xs`}>{p.dealerName ?? '—'}{p.dealerCode && <div className="font-mono text-slate-500">{p.dealerCode}</div>}</td>
                          <td className={`${td} whitespace-nowrap text-xs`}>{formatDate(p.joinedAt)}</td>
                          <td className={td}>
                            <div className="flex items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div className={`h-full rounded-full ${p.progress.achieved ? 'bg-emerald-500' : 'bg-amber-brand'}`} style={{ width: `${p.progress.percent}%` }} />
                              </div>
                              <span className="w-12 text-right font-mono text-xs">{p.progress.percent}%</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">{formatNum(p.progress.value)} / {formatNum(p.progress.target)} {p.progress.unit}</div>
                          </td>
                          <td className={td}>{p.progress.achieved ? <Badge tone="ok">reached</Badge> : <Badge tone="neutral">{formatNum(p.progress.remaining)} {p.progress.unit} to go</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

              {tab === 'dealers' && (d.dealers.length === 0 ? <Empty>No eligible active dealers.</Empty> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50"><tr>
                      <th className={th}>Dealer</th><th className={th}>Region</th><th className={th}>Decision</th><th className={th}>Note</th>
                      <th className={`${th} text-right`}>Painters joined</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.dealers.map((x) => (
                        <tr key={x.dealerId}>
                          <td className={td}><div className="font-medium text-navy">{x.name}</div><div className="font-mono text-xs text-slate-500">{x.code} · {x.city}</div></td>
                          <td className={`${td} text-xs`}>{x.region}</td>
                          <td className={td}>
                            <Badge tone={DECISION_TONE[x.status]}>{x.status}</Badge>
                            {x.decidedAt && <div className="mt-0.5 text-[11px] text-slate-500">{formatDateTime(x.decidedAt)}</div>}
                          </td>
                          <td className={`${td} max-w-64 text-xs text-slate-600`}>{x.note ?? '—'}</td>
                          <td className={`${td} text-right font-mono`}>{formatNum(x.joined)} <span className="text-slate-400">/ {formatNum(x.painters)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
