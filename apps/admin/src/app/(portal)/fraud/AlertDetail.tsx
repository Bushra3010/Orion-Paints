'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, Field, Input, Modal, Spinner, statusTone, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR } from '@/lib/format';
import { ALERT_LABEL, severityTone, type FraudAlert } from './shared';

interface Detail {
  alert: FraudAlert;
  scansAround: { id: string; serial: string; status: string; rejectionReason: string | null; cashPaid: number; device: string | null; latitude: number | null; longitude: number | null; scannedAt: string; painterName: string | null }[];
  related: { id: string; type: string; severity: number; status: string; targetEntity: string; createdAt: string }[];
}
type Target = 'qr' | 'batch' | 'dealer' | 'painter';

export function AlertDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [d, setD] = useState<Detail | null>(null);
  const [mode, setMode] = useState<null | 'resolved' | 'dismissed' | Target>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api<Detail>(`/admin/fraud-alerts/${id}`).then(setD).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setBusy(true);
    setError('');
    try {
      if (mode === 'resolved' || mode === 'dismissed') {
        await api(`/admin/fraud-alerts/${id}`, { method: 'PATCH', body: { status: mode, note } });
        toast(mode === 'resolved' ? 'Alert resolved' : 'Alert dismissed');
      } else {
        const r = await api<{ action: string }>(`/admin/fraud-alerts/${id}/block`, { method: 'POST', body: { target: mode, note } });
        toast(r.action);
      }
      setMode(null);
      setNote('');
      await load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    try {
      await api(`/admin/fraud-alerts/${id}`, { method: 'PATCH', body: { status: 'investigating' } });
      await load();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const a = d?.alert;
  const blockable: { target: Target; label: string; enabled: boolean; why?: string }[] = a ? [
    { target: 'qr', label: 'Block QR', enabled: a.qrStatus === 'active' && can('qrBatches', 'edit'),
      why: !a.qrCodeId ? 'No QR linked' : a.qrStatus === 'redeemed' ? 'Already redeemed: a redeemed coupon stays on record' : a.qrStatus === 'blocked' ? 'Already blocked' : undefined },
    { target: 'batch', label: `Block batch${a.batchNumber ? ` ${a.batchNumber}` : ''}`, enabled: Boolean(a.batchId) && a.batchStatus !== 'blocked' && can('qrBatches', 'edit') },
    { target: 'dealer', label: 'Put dealer on hold', enabled: Boolean(a.dealerId) && a.dealerStatus === 'active' && can('dealers', 'approve') },
    { target: 'painter', label: 'Put painter on hold', enabled: Boolean(a.painterId) && a.painterStatus === 'active' && can('painters', 'approve') },
  ] : [];

  return (
    <Modal open wide title={a ? `${ALERT_LABEL[a.type] ?? a.type} · severity ${a.severity}` : 'Alert'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!d || !a ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-xl text-sm text-slate-700">{a.details}</p>
            <div className="flex gap-1.5"><Badge tone={severityTone(a.severity)}>{`Severity ${a.severity}`}</Badge><Badge tone={a.status === 'investigating' ? 'warn' : 'neutral'}>{a.resolution ?? a.status}</Badge></div>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Target</dt><dd className="font-mono text-xs">{a.targetEntity}</dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Dealer</dt><dd>{a.dealerName ?? '—'} {a.dealerStatus && <Badge tone={statusTone(a.dealerStatus)}>{a.dealerStatus}</Badge>}<div className="text-xs text-slate-500">{a.dealerCode} · {a.dealerCity}</div></dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Painter</dt><dd>{a.painterName ?? '—'} {a.painterStatus && <Badge tone={statusTone(a.painterStatus)}>{a.painterStatus}</Badge>}<div className="font-mono text-xs text-slate-500">{a.painterPhone}</div></dd></div>
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">QR / batch</dt><dd>{a.qrStatus ? <Badge tone={statusTone(a.qrStatus)}>{a.qrStatus}</Badge> : '—'}<div className="font-mono text-xs text-slate-500">{a.batchNumber} {a.batchStatus && `(${a.batchStatus})`}</div></dd></div>
          </dl>

          {a.status !== 'investigating' && (
            <Alert tone={a.resolution === 'blocked' ? 'bad' : 'ok'}>
              <b>{a.resolution === 'blocked' ? 'Blocked' : a.status === 'resolved' ? 'Resolved' : 'Dismissed'}</b> {formatDateTime(a.resolvedAt)} by {a.resolvedBy}.
              {a.actionTaken && <> Action: {a.actionTaken}.</>} {a.notes && <> Note: “{a.notes}”</>}
            </Alert>
          )}

          <div>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Dealer&apos;s scans 2 hours either side</h3>
            {d.scansAround.length === 0 ? <p className="text-sm text-slate-500">No scans in that window.</p> : (
              <div className="max-h-56 overflow-y-auto rounded-md border border-slate-200">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className={th}>Time</th><th className={th}>Serial</th><th className={th}>Painter</th><th className={th}>Device</th><th className={th}>GPS</th><th className={`${th} text-right`}>Cash</th><th className={th}>Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.scansAround.map((s) => (
                      <tr key={s.id} className={s.serial === a.targetEntity ? 'bg-amber-50' : ''}>
                        <td className={`${td} whitespace-nowrap`}>{formatDateTime(s.scannedAt)}</td>
                        <td className={`${td} font-mono`}>{s.serial}</td>
                        <td className={td}>{s.painterName ?? '—'}</td>
                        <td className={`${td} max-w-32 truncate font-mono`} title={s.device ?? ''}>{s.device ?? '—'}</td>
                        <td className={`${td} font-mono`}>{s.latitude != null ? `${Number(s.latitude).toFixed(3)}, ${Number(s.longitude).toFixed(3)}` : '—'}</td>
                        <td className={`${td} text-right font-mono`}>{formatINR(s.cashPaid, true)}</td>
                        <td className={td}><Badge tone={statusTone(s.status)}>{s.status === 'rejected' ? s.rejectionReason ?? 'rejected' : s.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {d.related.length > 0 && (
            <div>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Other alerts on this dealer / painter</h3>
              <ul className="space-y-1 text-xs">
                {d.related.map((r) => (
                  <li key={r.id} className="flex items-center gap-2"><Badge tone={severityTone(r.severity)}>{String(r.severity)}</Badge>{ALERT_LABEL[r.type] ?? r.type}<span className="font-mono text-slate-500">{r.targetEntity}</span><span className="text-slate-400">{formatDateTime(r.createdAt)}</span><Badge>{r.status}</Badge></li>
                ))}
              </ul>
            </div>
          )}

          {!mode && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {a.status === 'investigating' ? (
                <>
                  {can('fraud', 'edit') && <Button variant="primary" onClick={() => setMode('resolved')}>Resolve…</Button>}
                  {can('fraud', 'edit') && <Button onClick={() => setMode('dismissed')}>Dismiss (false alarm)…</Button>}
                </>
              ) : can('fraud', 'edit') && <Button disabled={busy} onClick={reopen}>Reopen investigation</Button>}
              {can('fraud', 'approve') && (
                <div className="ml-auto flex flex-wrap gap-2">
                  {blockable.map((b) => (
                    <Button key={b.target} variant="danger" size="sm" disabled={!b.enabled} title={b.why} onClick={() => setMode(b.target)}>{b.label}…</Button>
                  ))}
                </div>
              )}
            </div>
          )}
          {mode && (
            <form onSubmit={submit} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label={mode === 'resolved' || mode === 'dismissed' ? 'Outcome note (kept on the case)' : `Reason for blocking (${mode})`} className="min-w-72 flex-1">
                <Input required minLength={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <Button type="submit" variant={mode === 'resolved' || mode === 'dismissed' ? 'primary' : 'danger'} disabled={busy}>
                {mode === 'resolved' ? 'Resolve' : mode === 'dismissed' ? 'Dismiss' : 'Confirm block'}
              </Button>
              <Button type="button" onClick={() => setMode(null)}>Back</Button>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
