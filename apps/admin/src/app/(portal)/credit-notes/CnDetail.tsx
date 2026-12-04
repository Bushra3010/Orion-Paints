'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Field, Input, Modal, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, monthName } from '@/lib/format';
import type { CreditNote } from '@/lib/types';

export interface Scan {
  id: string; scannedAt: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; points: number;
  painterName: string | null; painterPhone: string | null; sku: string | null; productName: string | null; packSize: string | null; batchNumber: string | null;
}

const APPROVED = ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'];

/** "Posted to ledger" / "Auto-posted" once the CN has been credited on the dealer's party ledger. */
export function PostedBadge({ cn }: { cn: Pick<CreditNote, 'postedAt' | 'autoPosted'> }) {
  if (!cn.postedAt) return null;
  return <Badge tone={cn.autoPosted ? 'info' : 'ok'}>{cn.autoPosted ? 'Auto-posted' : 'Posted to ledger'}</Badge>;
}

export function CnDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [cn, setCn] = useState<CreditNote | null>(null);
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adj, setAdj] = useState<{ amount: string; reason: string } | null>(null);
  const [disputeReason, setDisputeReason] = useState<string | null>(null);

  useEffect(() => {
    api<{ creditNote: CreditNote }>(`/admin/credit-notes/${id}`).then((r) => setCn(r.creditNote)).catch((e) => setError(e.message));
    api<{ scans: Scan[] }>(`/admin/credit-notes/${id}/scans`).then((r) => setScans(r.scans)).catch((e) => setError(e.message));
  }, [id]);

  async function run(action: string, reason?: string) {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ creditNote: CreditNote }>(`/admin/credit-notes/${id}/actions`, { method: 'POST', body: { action, ...(reason ? { reason } : {}) } });
      setCn(r.creditNote);
      setDisputeReason(null);
      toast(`${r.creditNote.cnNumber}: ${r.creditNote.status.replace(/_/g, ' ')}`);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveAdj(e: FormEvent) {
    e.preventDefault();
    if (!adj) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ creditNote: CreditNote }>(`/admin/credit-notes/${id}/adjustment`, { method: 'PATCH', body: { adjustments: Number(adj.amount), reason: adj.reason } });
      setCn(r.creditNote);
      setAdj(null);
      toast('Adjustment saved');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={cn ? `${cn.cnNumber}${cn.periodLabel ? ` · ${cn.periodLabel}` : ''}` : 'Credit note'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!cn ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-navy">{cn.dealerName}</div>
              <div className="text-xs text-slate-500">{cn.dealerCode} · {cn.city}, {cn.state} · {cn.periodKind === 'month' ? 'Month' : 'Day'}: <strong className="text-ink">{cn.periodLabel ?? monthName(cn.month)}</strong></div>
            </div>
            <div className="flex flex-wrap gap-1">
              <Badge tone={statusTone(cn.status)}>{cn.status}</Badge>
              <PostedBadge cn={cn} />
            </div>
          </div>
          {cn.periodOpen && (
            <Alert tone="warn">{cn.periodKind === 'month' ? 'This month' : 'This day'} is still in progress — counter scans keep adding to this CN. It can be submitted once {cn.periodKind === 'month' ? 'the month' : 'the day'} ends.</Alert>
          )}
          {cn.postedAt ? (
            <Alert tone="ok">{cn.autoPosted ? 'Auto-posted' : 'Posted'} to {cn.dealerName}’s party ledger on {formatDateTime(cn.postedAt)} as a credit of {formatINR(cn.approvedAmount)}. Corrections now need a ledger adjustment.</Alert>
          ) : APPROVED.includes(cn.status) && cn.approvedAmount <= 0 ? (
            <p className="text-xs text-slate-500">Zero-value CN — nothing to post on the party ledger.</p>
          ) : !APPROVED.includes(cn.status) && cn.actions.some((a) => a.action === 'approve') ? (
            <p className="text-xs text-slate-600">Approving posts this CN to the dealer’s party ledger straight away.</p>
          ) : null}

          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['Valid / rejected', `${cn.validScans} / ${cn.rejectedScans}`],
              ['Coupon cash', formatINR(cn.totalCash)],
              ['Adjustments', cn.adjustments ? formatINR(cn.adjustments) : '—'],
              [APPROVED.includes(cn.status) ? 'Approved CN (locked)' : 'CN amount', formatINR(cn.cnAmount)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-slate-50 p-2"><dt className="text-[11px] text-slate-500">{k}</dt><dd className="font-mono font-bold text-navy">{v}</dd></div>
            ))}
          </dl>
          {cn.adjustmentReason && <p className="text-xs text-slate-600">Adjustment reason: {cn.adjustmentReason}</p>}
          {cn.disputeReason && cn.status === 'disputed' && <Alert tone="warn">Disputed: {cn.disputeReason}</Alert>}

          <ul className="grid gap-1 text-xs text-slate-600 sm:grid-cols-2">
            <li>Verified (maker): {cn.verifiedByName ? `${cn.verifiedByName} · ${formatDateTime(cn.verifiedAt)}` : '—'}</li>
            <li>Approved (checker): {cn.approvedByName ? `${cn.approvedByName} · ${formatDateTime(cn.approvedAt)}` : '—'}</li>
            <li>Tally export: {cn.exportedAt ? `${formatDateTime(cn.exportedAt)} · ${cn.tallyVoucherRef}` : '—'}</li>
            <li>Posted on party ledger: {cn.postedAt ? `${formatDateTime(cn.postedAt)}${cn.autoPosted ? ' · automatic' : ''}` : 'Not yet'}</li>
            <li>CN issued to dealer: {cn.issuedAt ? formatDateTime(cn.issuedAt) : '—'}</li>
          </ul>

          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {cn.actions.filter((a) => a.action !== 'dispute').map((a) => (
              <span key={a.action} title={a.blockedReason ?? undefined}>
                <Button variant={a.action === 'send_back' ? 'secondary' : 'primary'} disabled={busy || !!a.blockedReason} onClick={() => run(a.action)}>{a.label}</Button>
              </span>
            ))}
            {cn.canAdjust && !adj && <Button onClick={() => setAdj({ amount: String(cn.adjustments || ''), reason: cn.adjustmentReason ?? '' })}>Adjust amount…</Button>}
            {cn.actions.some((a) => a.action === 'dispute' && !a.blockedReason) && disputeReason === null && (
              <Button variant="ghost" className="text-bad" onClick={() => setDisputeReason('')}>Mark disputed…</Button>
            )}
            <span className="ml-auto flex gap-2">
              <Link href={`/print/credit-note/${cn.id}`} target="_blank" className={buttonClass('ghost')}>Print statement</Link>
              {APPROVED.includes(cn.status) && cn.approvedAmount > 0 && can('creditNotes', 'export') && (
                <a href={`/bff/api/admin/credit-notes/${cn.id}/tally-xml`} download className={buttonClass('ghost')}>Tally XML</a>
              )}
            </span>
          </div>
          {cn.actions.filter((a) => a.blockedReason && a.action !== 'dispute').map((a) => (
            <p key={a.action} className="text-xs text-slate-500">{a.label}: {a.blockedReason}</p>
          ))}

          {adj && (
            <form onSubmit={saveAdj} className="flex flex-wrap items-end gap-2 rounded-md border border-slate-200 p-3">
              <Field label="Adjustment (₹, negative = deduction)" className="w-52"><Input required type="number" step="0.01" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></Field>
              <Field label="Reason" className="min-w-56 flex-1"><Input required minLength={3} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Field>
              <Button type="submit" variant="primary" disabled={busy}>Save</Button>
              <Button type="button" onClick={() => setAdj(null)}>Cancel</Button>
            </form>
          )}
          {disputeReason !== null && (
            <form onSubmit={(e) => { e.preventDefault(); run('dispute', disputeReason); }} className="flex flex-wrap items-end gap-2 rounded-md border border-rose-200 p-3">
              <Field label="What is disputed?" className="min-w-64 flex-1"><Input required minLength={3} autoFocus value={disputeReason} onChange={(e) => setDisputeReason(e.target.value)} /></Field>
              <Button type="submit" variant="danger" disabled={busy}>Mark disputed</Button>
              <Button type="button" onClick={() => setDisputeReason(null)}>Cancel</Button>
            </form>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-navy">Scans in this credit note{scans ? ` (${scans.length})` : ''}</h3>
            {!scans ? <Spinner /> : (
              <div className="max-h-72 overflow-y-auto rounded-md border border-slate-100">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Time</th><th className={th}>QR serial</th><th className={th}>Painter</th><th className={th}>Product</th><th className={th}>Result</th><th className={`${th} text-right`}>Cash</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {scans.map((s) => (
                      <tr key={s.id} className={s.status === 'valid' ? '' : 'bg-rose-50/40'}>
                        <td className={`${td} whitespace-nowrap`}>{formatDateTime(s.scannedAt)}</td>
                        <td className={`${td} font-mono`}>{s.serial}</td>
                        <td className={td}>{s.painterName ?? '—'}</td>
                        <td className={`${td} whitespace-nowrap`}>{s.sku ? `${s.sku} · ${s.packSize}` : '—'}</td>
                        <td className={td}>{s.status === 'valid' ? <Badge tone="ok">valid</Badge> : <Badge tone="bad">{s.rejectionReason ?? s.status}</Badge>}</td>
                        <td className={`${td} text-right font-mono`}>{s.status === 'valid' ? formatINR(s.cashPaid) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
