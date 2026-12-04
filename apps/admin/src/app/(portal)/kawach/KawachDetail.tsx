'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useCan } from '@/components/session';
import { Alert, Badge, Button, buttonClass, Field, Input, Modal, Spinner, toast } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { formatDate, formatDateTime, formatINR, formatNum } from '@/lib/format';
import type { KawachPolicy } from '@/lib/types';
import { KAWACH_LABEL, kawachTone, MEMBER_LABEL, ageOn } from './shared';

export function KawachDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const [k, setK] = useState<KawachPolicy | null>(null);
  const [mode, setMode] = useState<'none' | 'issue' | 'cancel' | 'cover'>('none');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState({ cardMemberId: '', policyNumber: '', issuedDate: '', expiryDate: '' });
  const [reason, setReason] = useState('');
  const [cover, setCover] = useState({ amount: '', reason: '' });

  useEffect(() => {
    api<{ policy: KawachPolicy }>(`/admin/kawach/${id}`).then((r) => setK(r.policy)).catch((e) => setError(e.message));
  }, [id]);

  async function run(fn: () => Promise<{ policy: KawachPolicy }>, done: string) {
    setBusy(true);
    setError('');
    try {
      const r = await fn();
      setK(r.policy);
      setMode('none');
      toast(done);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function openIssue() {
    setF({ cardMemberId: k?.cardMemberId ?? '', policyNumber: k?.policyNumber ?? '', issuedDate: k?.issuedDate ?? '', expiryDate: k?.expiryDate ?? '' });
    setFile(null);
    setMode('issue');
  }
  function submitIssue(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError('Attach the policy PDF');
    if (file.size > 10 * 1024 * 1024) return setError('The PDF must be 10 MB or smaller');
    const form = new FormData();
    form.append('cardMemberId', f.cardMemberId.trim());
    form.append('policyNumber', f.policyNumber.trim());
    if (f.issuedDate) form.append('issuedDate', f.issuedDate);
    if (f.expiryDate) form.append('expiryDate', f.expiryDate);
    form.append('policyPdf', file);
    run(() => apiUpload(`/admin/kawach/${id}/issue`, form), k?.status === 'active' ? 'Policy details updated' : 'Kawach card issued · now visible in the Painter App');
  }
  const submitCancel = (e: FormEvent) => {
    e.preventDefault();
    run(() => api(`/admin/kawach/${id}/cancel`, { method: 'POST', body: { reason } }), `Application cancelled · ${formatNum(k?.annualPointsCost ?? 0)} points refunded`);
  };

  function openCover() {
    setCover({ amount: String(k?.coverageAmount ?? ''), reason: '' });
    setError('');
    setMode('cover');
  }
  const submitCover = (e: FormEvent) => {
    e.preventDefault();
    const amount = Number(cover.amount);
    run(() => api(`/admin/kawach/${id}/coverage`, { method: 'PATCH', body: { coverageAmount: amount, reason: cover.reason.trim() } }),
      `Cover changed to ${formatINR(amount, true)} for ${k?.painterName ?? 'this painter'}`);
  };

  const steps = k ? [
    { label: 'Applied in app', at: k.requestDate, done: true },
    { label: 'Forwarded to insurer', at: k.forwardedDate, done: Boolean(k.forwardedDate), by: k.forwardedBy },
    { label: 'Card issued', at: k.issuedDate && k.status !== 'submitted_to_insurer' ? k.issuedDate : null, done: Boolean(k.policyNumber), by: k.issuedBy },
  ] : [];
  const edit = can('kawach', 'edit');
  const coverEditable = edit && k !== null && !['cancelled', 'expired'].includes(k.effectiveStatus);
  const members = k?.members ?? [];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Modal open wide title={k ? `Suraksha Kawach · ${k.painterName}` : 'Suraksha Kawach'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!k ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-navy">{k.painterName} <span className="font-mono text-sm font-normal text-slate-500">{k.painterPhone}</span></div>
              <div className="text-xs text-slate-500">{k.painterCity} · {k.painterRegion} · Dealer {k.dealerName ?? '—'} · Wallet {formatNum(k.painterPoints)} Pts</div>
              <div className="mt-1 flex gap-1.5">
                <Badge tone={k.kycStatus === 'verified' ? 'ok' : 'warn'}>{`KYC ${k.kycStatus}${k.kycDocType ? ` · ${k.kycDocType}` : ''}`}</Badge>
                {k.painterStatus !== 'active' && <Badge tone="warn">{`Account ${k.painterStatus}`}</Badge>}
                {k.renewalOf && <Badge tone="info">Renewal</Badge>}
              </div>
            </div>
            <Badge tone={kawachTone(k.effectiveStatus)}>{KAWACH_LABEL[k.effectiveStatus] ?? k.effectiveStatus}</Badge>
          </div>

          {k.status === 'cancelled' ? (
            <Alert tone="warn">Cancelled {formatDateTime(k.cancelledAt)}{k.cancelledBy && ` by ${k.cancelledBy}`} — {k.cancelReason}. {formatNum(k.annualPointsCost)} points were refunded.</Alert>
          ) : (
            <ol className="grid grid-cols-3 gap-1 text-center text-[11px]">
              {steps.map((s) => (
                <li key={s.label} className={`rounded-md px-1 py-2 ${s.done ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-400'}`}>
                  <div className="font-semibold">{s.label}</div>
                  <div>{s.done && s.at ? (s.at.length === 10 ? formatDate(s.at) : formatDateTime(s.at)) : '—'}</div>
                  {s.done && s.by && <div className="text-[10px] opacity-80">by {s.by}</div>}
                </li>
              ))}
            </ol>
          )}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Nominee</dt><dd>{k.nominee?.name ?? '—'} ({k.nominee?.relation ?? '—'})<div className="font-mono text-xs text-slate-500">{k.nominee?.phone}</div></dd></div>
            <div>
              <dt className="flex items-center gap-2 text-[11px] font-semibold uppercase text-slate-500">
                Cover · GHI family floater
                {coverEditable && mode === 'none' && <button type="button" className="normal-case text-orange-ink hover:underline" onClick={openCover}>Edit</button>}
              </dt>
              <dd>{formatINR(k.coverageAmount, true)}<div className="text-xs text-slate-500">{formatNum(k.annualPointsCost)} points paid</div></dd>
            </div>
            <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Auto-renew</dt><dd>{k.autoRenew ? 'On' : 'Off'}</dd></div>
            {k.policyNumber && <>
              <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Policy number</dt><dd className="font-mono">{k.policyNumber}</dd></div>
              <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Card member ID</dt><dd className="font-mono">{k.cardMemberId}</dd></div>
              <div><dt className="text-[11px] font-semibold uppercase text-slate-500">Cover period</dt><dd>{formatDate(k.issuedDate)} – {formatDate(k.expiryDate)}</dd></div>
            </>}
          </dl>

          <div className="rounded-md border border-slate-200">
            <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold uppercase text-slate-500">
              Lives covered ({1 + members.length}) · painter + family
            </div>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-slate-100">
                <tr><td className="px-3 py-1.5 font-medium">{k.painterName}</td><td className="px-3 py-1.5 text-slate-500">Self (painter)</td><td className="px-3 py-1.5" /></tr>
                {members.map((m, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 font-medium">{m.name}</td>
                    <td className="px-3 py-1.5 text-slate-500">{MEMBER_LABEL[m.relation] ?? m.relation}</td>
                    <td className="px-3 py-1.5 text-right text-xs text-slate-500">{formatDate(m.dob)} · {ageOn(m.dob, today)} yrs</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {members.length === 0 && <div className="px-3 pb-2 text-xs text-slate-500">No spouse or children listed: the painter alone is covered.</div>}
          </div>

          {k.hasDocument && (
            <div className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-sm">
              <span>📄 {k.documentName} <span className="text-xs text-slate-500">({Math.ceil((k.documentSize ?? 0) / 1024)} KB)</span></span>
              <a className={buttonClass('secondary', 'sm')} href={`/bff/api/admin/kawach/${k.id}/document`} target="_blank" rel="noopener">View PDF</a>
            </div>
          )}

          {mode === 'none' && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {edit && k.status === 'pending_submission' && (
                <Button variant="primary" disabled={busy} onClick={() => run(() => api(`/admin/kawach/${id}/forward`, { method: 'POST' }), 'Forwarded to the insurer desk')}>Forward to Insurer Desk</Button>
              )}
              {edit && k.status === 'submitted_to_insurer' && <Button variant="primary" onClick={openIssue}>Issue Kawach Card…</Button>}
              {edit && k.status === 'active' && <Button onClick={openIssue}>Correct details / replace PDF…</Button>}
              {can('kawach', 'approve') && ['pending_submission', 'submitted_to_insurer'].includes(k.status) && (
                <Button variant="ghost" className="ml-auto text-bad" onClick={() => setMode('cancel')}>Cancel &amp; refund…</Button>
              )}
            </div>
          )}

          {mode === 'issue' && (
            <form onSubmit={submitIssue} className="grid grid-cols-1 gap-3 rounded-md bg-slate-50 p-3 sm:grid-cols-2">
              <Field label="Policy PDF from the insurer" className="sm:col-span-2" hint="PDF up to 10 MB. Stored privately; only this painter and HQ staff can open it.">
                <input type="file" required accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-semibold" />
              </Field>
              <Field label="Card member ID"><Input required minLength={3} value={f.cardMemberId} onChange={(e) => setF((x) => ({ ...x, cardMemberId: e.target.value }))} className="font-mono" /></Field>
              <Field label="Policy number"><Input required minLength={3} value={f.policyNumber} onChange={(e) => setF((x) => ({ ...x, policyNumber: e.target.value }))} className="font-mono" /></Field>
              <Field label="Cover starts" hint={k.renewalOf ? 'Blank = day after the current cover ends' : 'Blank = today'}><Input type="date" value={f.issuedDate} onChange={(e) => setF((x) => ({ ...x, issuedDate: e.target.value }))} /></Field>
              <Field label="Cover ends" hint="Blank = one year from start"><Input type="date" value={f.expiryDate} onChange={(e) => setF((x) => ({ ...x, expiryDate: e.target.value }))} /></Field>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Uploading…' : k.status === 'active' ? 'Save changes' : 'Issue Kawach Card'}</Button>
                <Button type="button" onClick={() => setMode('none')}>Back</Button>
              </div>
            </form>
          )}

          {mode === 'cover' && (
            <form onSubmit={submitCover} className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3">
              <Field label="Cover for this policy (₹)" className="w-44" hint={`Plan-wide cover is set on the Kawach page; this changes ${k.painterName} only.`}>
                <Input required autoFocus type="number" min={10000} max={100000000} step={1} value={cover.amount} onChange={(e) => setCover((x) => ({ ...x, amount: e.target.value }))} className="font-mono" />
              </Field>
              <Field label="Reason (kept in the audit log)" className="min-w-64 flex-1">
                <Input required minLength={3} maxLength={500} value={cover.reason} onChange={(e) => setCover((x) => ({ ...x, reason: e.target.value }))} />
              </Field>
              <Button type="submit" variant="primary" disabled={busy}>Save cover</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}

          {mode === 'cancel' && (
            <form onSubmit={submitCancel} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <Field label="Reason (the painter sees that it was cancelled)" className="min-w-64 flex-1"><Input required minLength={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <Button type="submit" variant="danger" disabled={busy}>Cancel &amp; refund {formatNum(k.annualPointsCost)} Pts</Button>
              <Button type="button" onClick={() => setMode('none')}>Back</Button>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}
