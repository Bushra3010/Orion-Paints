'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, ConfirmDialog, Empty, Field, Input, Modal, Select, Spinner, statusTone, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatINR, formatNum } from '@/lib/format';
import type { Painter } from '@/lib/types';
import { Avatar } from './Avatar';
import { kawachLabel, kawachTone, WALLET_LABEL } from './shared';
import { PainterForm } from './PainterForm';

interface Detail {
  painter: Painter;
  wallet: { id: string; type: string; pointsDelta: number; balanceAfter: number; description: string; createdAt: string }[];
  scans: { id: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; points: number; scannedAt: string; dealerName: string; product: string | null; packSize: string | null }[];
  orders: { id: string; orderNumber: string; status: string; totalPoints: number; createdAt: string }[];
  kawach: { id: string; status: string; policyNumber: string | null; cardMemberId: string | null; requestDate: string; issuedDate: string | null; expiryDate: string | null; annualPointsCost: number }[];
}

export function PainterDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<'wallet' | 'scans' | 'orders' | 'kawach'>('wallet');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<'none' | 'reject' | 'points' | 'archive'>('none');
  const [reason, setReason] = useState('');
  const [pts, setPts] = useState({ type: 'admin_bonus', points: '', reason: '' });

  const load = useCallback(() => api<Detail>(`/admin/painters/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function act(path: string, body: unknown, done: string, method = 'PATCH') {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/painters/${id}${path}`, { method, body });
      toast(done);
      setMode('none');
      setReason('');
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const submitReject = (e: FormEvent) => { e.preventDefault(); act('/kyc', { kycStatus: 'rejected', reason }, 'KYC rejected'); };
  const submitPoints = (e: FormEvent) => {
    e.preventDefault();
    act('/points', { type: pts.type, points: Number(pts.points), reason: pts.reason }, 'Points posted to the wallet', 'POST');
    setPts({ type: 'admin_bonus', points: '', reason: '' });
  };

  const p = d?.painter;
  const approve = can('painters', 'approve');

  return (
    <>
      <Modal open wide title={p ? p.name : 'Painter'} onClose={onClose}>
        {error && <div className="mb-3"><Alert>{error}</Alert></div>}
        {!d || !p ? <Spinner /> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <Avatar name={p.name} />
                <div>
                  <div className="font-mono text-sm">{p.phone}</div>
                  <div className="text-xs text-slate-500">{p.city} · {p.region} · Mapped to {p.dealerName ?? '—'} ({p.dealerCode})</div>
                  <div className="text-xs text-slate-500">Enrolled {formatDate(p.createdAt)} · App language {p.preferredLanguage === 'hi' ? 'हिंदी' : 'English'}</div>
                </div>
              </div>
              <div className="flex gap-1.5"><Badge tone={statusTone(p.status)}>{p.status}</Badge><Badge tone={kawachTone(p.kawachStatus)}>{`Kawach: ${kawachLabel(p.kawachStatus)}`}</Badge></div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ['Reward points', `${formatNum(p.rewardPoints)} Pts`],
                ['Lifetime cash earned', formatINR(p.lifetimeCashEarned, true)],
                ['This month', `${formatNum(Math.round(p.monthlyLitres))} L · ${p.monthlyScans} scans`],
                ['Last scan', formatDateTime(p.lastScanAt)],
              ].map(([l, v]) => (
                <div key={l} className="rounded-md bg-slate-50 px-3 py-2"><div className="text-[11px] font-semibold uppercase text-slate-500">{l}</div><div className="font-mono text-sm font-semibold text-navy">{v}</div></div>
              ))}
            </div>

            <div className="rounded-md border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase text-slate-500">KYC</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <Badge tone={statusTone(p.kycStatus)}>{p.kycStatus}</Badge>
                    <span className="font-mono text-sm">{p.kycDocType ? `${p.kycDocType} ${p.kycDocNumber}` : 'No document on file'}</span>
                    {p.kycDocUploaded && approve && (
                      <a href={`/bff/api/admin/painters/${p.id}/kyc-document`} target="_blank" rel="noopener" className="text-xs font-semibold text-amber-brand hover:underline">View uploaded document ↗</a>
                    )}
                  </div>
                  {p.kycStatus === 'verified' && <div className="mt-1 text-xs text-slate-500">Verified {formatDateTime(p.kycVerifiedAt)}{p.kycVerifiedBy && ` by ${p.kycVerifiedBy}`}</div>}
                  {p.kycStatus === 'rejected' && <div className="mt-1 text-xs text-bad">Rejected: {p.kycRejectionReason}</div>}
                </div>
                {approve && p.status !== 'archived' && mode !== 'reject' && (
                  <div className="flex gap-2">
                    {p.kycStatus !== 'verified' && <Button size="sm" variant="primary" disabled={busy || !p.kycDocType} title={p.kycDocType ? undefined : 'Add a KYC document first'} onClick={() => act('/kyc', { kycStatus: 'verified' }, 'KYC verified')}>Approve KYC</Button>}
                    {p.kycStatus !== 'rejected' && <Button size="sm" onClick={() => setMode('reject')}>Reject…</Button>}
                  </div>
                )}
              </div>
              {mode === 'reject' && (
                <form onSubmit={submitReject} className="mt-3 flex flex-wrap items-end gap-2">
                  <Field label="Reason (shown to the dealer)" className="min-w-64 flex-1"><Input required minLength={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Aadhaar photo is unreadable" /></Field>
                  <Button type="submit" variant="danger" disabled={busy}>Reject KYC</Button>
                  <Button type="button" onClick={() => setMode('none')}>Back</Button>
                </form>
              )}
            </div>

            <div className="text-xs text-slate-600">
              <span className="font-semibold">Nominee:</span> {p.nomineeName ? `${p.nomineeName} (${p.nomineeRelation ?? '—'}) · ${p.nomineePhone ?? '—'}` : 'Not recorded'}
              {p.address && <> · <span className="font-semibold">Address:</span> {p.address} {p.pincode}</>}
            </div>

            {p.status !== 'archived' && (
              <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                {can('painters', 'edit') && <Button size="sm" onClick={() => setEditing(true)}>Edit profile</Button>}
                {approve && <Button size="sm" onClick={() => setMode(mode === 'points' ? 'none' : 'points')}>Bonus / adjust points…</Button>}
                {approve && p.status === 'active' && <Button size="sm" disabled={busy} onClick={() => act('/status', { status: 'hold' }, `${p.name} put on hold`)}>Put on hold</Button>}
                {approve && p.status === 'hold' && <Button size="sm" variant="primary" disabled={busy} onClick={() => act('/status', { status: 'active' }, `${p.name} reactivated`)}>Activate</Button>}
                {approve && <Button size="sm" variant="ghost" className="ml-auto text-bad" onClick={() => setMode('archive')}>Archive…</Button>}
              </div>
            )}
            {mode === 'points' && (
              <form onSubmit={submitPoints} className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3">
                <Field label="Type" className="w-40">
                  <Select value={pts.type} onChange={(e) => setPts((x) => ({ ...x, type: e.target.value }))}><option value="admin_bonus">HQ bonus</option><option value="admin_adjustment">Adjustment (±)</option></Select>
                </Field>
                <Field label="Points" className="w-28"><Input required type="number" step={1} min={pts.type === 'admin_bonus' ? 1 : undefined} value={pts.points} onChange={(e) => setPts((x) => ({ ...x, points: e.target.value }))} className="font-mono" /></Field>
                <Field label="Reason (shown on the statement)" className="min-w-56 flex-1"><Input required minLength={3} maxLength={200} value={pts.reason} onChange={(e) => setPts((x) => ({ ...x, reason: e.target.value }))} /></Field>
                <Button type="submit" variant="primary" disabled={busy}>Post</Button>
              </form>
            )}

            <Tabs value={tab} onChange={setTab} tabs={[
              { value: 'wallet', label: `Wallet statement (${d.wallet.length})` },
              { value: 'scans', label: `Scans (${d.scans.length})` },
              { value: 'orders', label: `Life Store (${d.orders.length})` },
              { value: 'kawach', label: `Kawach (${d.kawach.length})` },
            ]} />
            <div className="max-h-80 overflow-y-auto">
              {tab === 'wallet' && (d.wallet.length === 0 ? <Empty>No points movements yet.</Empty> : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>When</th><th className={th}>Type</th><th className={th}>Details</th><th className={`${th} text-right`}>Points</th><th className={`${th} text-right`}>Balance</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.wallet.map((w) => (
                      <tr key={w.id}>
                        <td className={`${td} whitespace-nowrap`}>{formatDateTime(w.createdAt)}</td>
                        <td className={td}>{WALLET_LABEL[w.type] ?? w.type}</td>
                        <td className={`${td} text-slate-600`}>{w.description}</td>
                        <td className={`${td} text-right font-mono font-semibold ${w.pointsDelta < 0 ? 'text-bad' : 'text-emerald-700'}`}>{w.pointsDelta > 0 ? '+' : ''}{formatNum(w.pointsDelta)}</td>
                        <td className={`${td} text-right font-mono`}>{formatNum(w.balanceAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
              {tab === 'scans' && (d.scans.length === 0 ? <Empty>No coupon scans yet.</Empty> : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>When</th><th className={th}>Serial</th><th className={th}>Product</th><th className={th}>Dealer</th><th className={`${th} text-right`}>Cash</th><th className={`${th} text-right`}>Pts</th><th className={th}>Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.scans.map((s) => (
                      <tr key={s.id}>
                        <td className={`${td} whitespace-nowrap`}>{formatDateTime(s.scannedAt)}</td>
                        <td className={`${td} font-mono`}>{s.serial}</td>
                        <td className={td}>{s.product ? `${s.product} ${s.packSize}` : '—'}</td>
                        <td className={td}>{s.dealerName}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(s.cashPaid, true)}</td>
                        <td className={`${td} text-right font-mono`}>{formatNum(s.points)}</td>
                        <td className={td}><Badge tone={statusTone(s.status)}>{s.status === 'rejected' ? (s.rejectionReason ?? 'rejected') : s.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
              {tab === 'orders' && (d.orders.length === 0 ? <Empty>No Life Store orders.</Empty> : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Order</th><th className={th}>Placed</th><th className={`${th} text-right`}>Points</th><th className={th}>Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.orders.map((o) => (
                      <tr key={o.id}><td className={`${td} font-mono`}>{o.orderNumber}</td><td className={td}>{formatDateTime(o.createdAt)}</td><td className={`${td} text-right font-mono`}>{formatNum(o.totalPoints)}</td><td className={td}><Badge tone={statusTone(o.status)}>{o.status}</Badge></td></tr>
                    ))}
                  </tbody>
                </table>
              ))}
              {tab === 'kawach' && (d.kawach.length === 0 ? <Empty>Never enrolled in Suraksha Kawach.</Empty> : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Requested</th><th className={th}>Policy</th><th className={th}>Cover</th><th className={`${th} text-right`}>Points</th><th className={th}>Status</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.kawach.map((k) => (
                      <tr key={k.id}>
                        <td className={td}>{formatDate(k.requestDate)}</td>
                        <td className={`${td} font-mono`}>{k.policyNumber ?? '—'}<div className="text-slate-500">{k.cardMemberId}</div></td>
                        <td className={td}>{k.issuedDate ? `${formatDate(k.issuedDate)} – ${formatDate(k.expiryDate)}` : '—'}</td>
                        <td className={`${td} text-right font-mono`}>{formatNum(k.annualPointsCost)}</td>
                        <td className={td}><Badge tone={statusTone(k.status)}>{k.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
            </div>
          </div>
        )}
      </Modal>
      {editing && p && <PainterForm painter={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); onChanged(); }} />}
      <ConfirmDialog open={mode === 'archive'} title={`Archive ${p?.name ?? 'painter'}?`} confirmLabel="Archive painter" busy={busy}
        message={<>The painter can no longer sign in or be scanned for. Scans, wallet history and Kawach records are kept (nothing is deleted). Unspent points: <b>{formatNum(p?.rewardPoints ?? 0)}</b>.</>}
        onClose={() => setMode('none')} onConfirm={() => act('/status', { status: 'archived' }, `${p?.name} archived`)} />
    </>
  );
}
