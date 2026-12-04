'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, ErrorState, Field, Input, Sheet, Spinner, toast } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { date, inr, num } from '@/lib/format';

interface Painter { id: string; name: string; phone: string; city: string; kycStatus: string; status: string; rewardPoints: number }
interface Detail extends Painter {
  kycDocType: string | null; kycDocNumber: string | null; kycDocUploaded: boolean; kycRejectionReason: string | null;
  nomineeName: string | null; nomineeRelation: string | null; nomineePhone: string | null;
}
interface Board {
  month: string;
  ranking: { rank: number; id: string; name: string; phone: string; status: string; kycStatus: string; scans: number; litres: number; points: number; cash: number }[];
  inactive: { id: string; name: string; phone: string; lastScanAt: string | null }[];
}
const DOC_TYPES = ['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence'];
const kycTone = (s: string) => (s === 'verified' ? 'ok' : s === 'rejected' ? 'bad' : 'warn') as 'ok' | 'bad' | 'warn';

/** PRD §4.2 #3 Painter Management Hub and #6 Painter Performance Analytics. */
export function PaintersHub() {
  const params = useSearchParams();
  const [tab, setTab] = useState<'list' | 'leaderboard'>(params.get('tab') === 'leaderboard' ? 'leaderboard' : 'list');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 250); return () => clearTimeout(t); }, [search]);
  const { data, error, reload } = useApi<{ painters: Painter[] }>(`/dealer/painters${q ? `?search=${encodeURIComponent(q)}` : ''}`);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="page-title">Painters</h1>
        {tab === 'list' && <Button className="min-h-10 px-4 text-sm" onClick={() => setAdding(true)}>+ Add painter</Button>}
      </div>
      <div role="tablist" className="grid grid-cols-2 rounded-2xl bg-white p-1 shadow-card ring-1 ring-black/5">
        {(['list', 'leaderboard'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`min-h-11 rounded-xl text-sm font-bold transition-colors ${tab === t ? 'bg-navy text-mango shadow' : 'text-slate-600'}`}>
            {t === 'list' ? 'My painters' : 'Leaderboard'}
          </button>
        ))}
      </div>

      {tab === 'leaderboard' ? <Leaderboard /> : (
        <>
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or mobile" aria-label="Search painters" />
          {error ? <ErrorState error={error} onRetry={reload} /> : !data ? <Spinner /> : data.painters.length === 0 ? (
            <p className="py-10 text-center text-slate-500">No painters yet. Tap “Add painter” to enrol one.</p>
          ) : (
            <ul className="space-y-2">
              {data.painters.map((p) => (
                <li key={p.id}>
                  <button onClick={() => setOpenId(p.id)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200 shadow-card active:ring-amber-brand">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-navy text-sm font-bold text-mango">{p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-navy">{p.name}</span><span className="block font-mono text-xs text-slate-500">{p.phone} · {num(p.rewardPoints)} pts</span></span>
                    <span className="flex flex-col items-end gap-1">
                      <Badge tone={kycTone(p.kycStatus)}>KYC {p.kycStatus}</Badge>
                      {p.status !== 'active' && <Badge tone="neutral">On hold</Badge>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {openId && <PainterSheet id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
      <PainterForm open={adding} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); setOpenId(id); }} />
    </div>
  );
}

function Leaderboard() {
  const { data, error, reload } = useApi<Board>('/dealer/leaderboard');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">{new Date(`${data.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })} · ranked by litres moved</p>
      <ol className="space-y-2">
        {data.ranking.map((r) => (
          <li key={r.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200 shadow-card">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-mono font-bold ${r.rank <= 3 && r.scans ? 'bg-mango text-navy' : 'bg-slate-100 text-slate-500'}`}>{r.rank}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-navy">{r.name}</span><span className="block text-xs text-slate-500">{r.scans} scans · {inr(r.cash)} cash · {num(r.points)} pts</span></span>
            <span className="font-mono font-bold text-navy">{num(Math.round(r.litres))} L</span>
          </li>
        ))}
      </ol>
      {data.inactive.length > 0 && (
        <section className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
          <h2 className="font-bold text-amber-900">Inactive painters (no scan in 30 days)</h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-900">
            {data.inactive.map((p) => (
              <li key={p.id} className="flex justify-between gap-2"><span>{p.name} <a href={`tel:+91${p.phone}`} className="font-mono text-xs underline">{p.phone}</a></span><span className="text-xs">{p.lastScanAt ? `last ${date(p.lastScanAt)}` : 'never scanned'}</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PainterSheet({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = useApi<{ painter: Detail }>(`/dealer/painters/${id}`);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const p = data?.painter;

  async function setStatus(status: 'active' | 'hold') {
    setBusy(true);
    try {
      await api(`/dealer/painters/${id}/status`, { method: 'PATCH', body: { status } });
      toast(status === 'hold' ? 'Painter put on hold' : 'Painter activated');
      reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    if (file.size > 5 * 1024 * 1024) return toast('The file must be 5 MB or smaller', 'bad');
    setBusy(true);
    try {
      const form = new FormData();
      form.append('document', file);
      const r = await fetch(`/bff/api/dealer/painters/${id}/kyc-document`, { method: 'POST', body: form });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? 'Upload failed');
      toast('KYC document sent to Orion HQ for verification');
      reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet open={!editing} onClose={onClose} title={p?.name ?? 'Painter'}>
        {error ? <ErrorState error={error} onRetry={reload} /> : !p ? <Spinner /> : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2"><Badge tone={kycTone(p.kycStatus)}>KYC {p.kycStatus}</Badge><Badge tone={p.status === 'active' ? 'ok' : 'neutral'}>{p.status === 'active' ? 'Active' : 'On hold'}</Badge></div>
            {p.kycStatus === 'rejected' && p.kycRejectionReason && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">HQ rejected the KYC: {p.kycRejectionReason}. Upload a clearer document.</p>}
            <dl className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200">
              {[
                ['Mobile', <a key="m" href={`tel:+91${p.phone}`} className="font-mono underline">{p.phone}</a>],
                ['City', p.city],
                ['Reward points', <span key="r" className="font-mono">{num(p.rewardPoints)}</span>],
                ['KYC document', p.kycDocType ? `${p.kycDocType} ${p.kycDocNumber}` : 'Not added'],
                ['Document photo', p.kycDocUploaded ? 'Uploaded ✓' : 'Not uploaded'],
                ['Nominee', p.nomineeName ? `${p.nomineeName} (${p.nomineeRelation ?? '—'})` : 'Not added'],
              ].map(([k, v]) => <div key={String(k)} className="flex justify-between gap-3 px-4 py-2.5 text-sm"><dt className="text-slate-500">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
            </dl>
            <label className={`flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-4 font-semibold text-navy ${busy ? 'opacity-50' : ''}`}>
              📷 {p.kycDocUploaded ? 'Replace KYC photo / PDF' : 'Upload KYC photo / PDF'}
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" className="sr-only" disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => setEditing(true)}>Edit details</Button>
              {p.status === 'active'
                ? <Button variant="outline" disabled={busy} onClick={() => setStatus('hold')}>Put on hold</Button>
                : <Button variant="dark" disabled={busy} onClick={() => setStatus('active')}>Activate</Button>}
            </div>
          </div>
        )}
      </Sheet>
      {p && <PainterForm open={editing} painter={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); onChanged(); }} />}
    </>
  );
}

function PainterForm({ open, painter, onClose, onSaved }: { open: boolean; painter?: Detail; onClose: () => void; onSaved: (id: string) => void }) {
  const blank = { name: '', phone: '', city: '', kycDocType: 'Aadhaar', kycDocNumber: '', nomineeName: '', nomineeRelation: '', nomineePhone: '' };
  const [f, setF] = useState(blank);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refill the form each time the sheet opens
    setF(painter ? { name: painter.name, phone: painter.phone, city: painter.city, kycDocType: painter.kycDocType ?? 'Aadhaar', kycDocNumber: '',
      nomineeName: painter.nomineeName ?? '', nomineeRelation: painter.nomineeRelation ?? '', nomineePhone: painter.nomineePhone ?? '' } : blank);
    setError('');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body: Record<string, unknown> = { name: f.name, city: f.city, nomineeName: f.nomineeName, nomineeRelation: f.nomineeRelation, nomineePhone: f.nomineePhone };
    if (!painter) body.phone = f.phone;
    // The document number is only sent when typed, so editing other details never resets KYC.
    if (f.kycDocNumber.trim()) Object.assign(body, { kycDocType: f.kycDocType, kycDocNumber: f.kycDocNumber.trim() });
    try {
      const r = painter
        ? await api<{ painter: Detail }>(`/dealer/painters/${painter.id}`, { method: 'PATCH', body })
        : await api<{ painter: Detail }>('/dealer/painters', { method: 'POST', body });
      toast(painter ? 'Painter updated' : `${f.name} added · KYC goes to Orion HQ for verification`);
      onSaved(r.painter.id);
    } catch (err) {
      const ae = err as ApiError;
      setError(ae.code === 'validation_error' ? ((ae.details as { message: string }[] | undefined)?.map((d) => d.message).join(', ') ?? ae.message) : ae.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={painter ? `Edit ${painter.name}` : 'Add new painter'}
      footer={<Button block type="submit" form="dealer-painter" disabled={busy}>{busy ? 'Saving…' : painter ? 'Save' : 'Add painter'}</Button>}>
      <form id="dealer-painter" onSubmit={submit} className="space-y-3">
        <Field label="Full name"><Input required minLength={2} value={f.name} onChange={set('name')} autoComplete="off" /></Field>
        <Field label="Mobile (painter signs in with this)" hint={painter ? 'To change the mobile number, contact Orion HQ.' : undefined}>
          <Input required type="tel" inputMode="numeric" value={f.phone} onChange={set('phone')} disabled={Boolean(painter)} className="font-mono" />
        </Field>
        <Field label="City"><Input required minLength={2} value={f.city} onChange={set('city')} /></Field>
        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <Field label="ID type">
            <select value={f.kycDocType} onChange={set('kycDocType')} className="min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-2 text-base">
              {DOC_TYPES.map((d) => <option key={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="ID number" hint={painter?.kycDocNumber ? `On file: ${painter.kycDocNumber}. A new number goes back to HQ for verification.` : 'Aadhaar or PAN number'}>
            <Input value={f.kycDocNumber} onChange={set('kycDocNumber')} className="font-mono" autoComplete="off" />
          </Field>
        </div>
        <Field label="Nominee name"><Input value={f.nomineeName} onChange={set('nomineeName')} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Relation"><Input value={f.nomineeRelation} onChange={set('nomineeRelation')} placeholder="Wife, Son…" /></Field>
          <Field label="Nominee mobile"><Input type="tel" inputMode="numeric" value={f.nomineePhone} onChange={set('nomineePhone')} className="font-mono" /></Field>
        </div>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}
      </form>
    </Sheet>
  );
}
