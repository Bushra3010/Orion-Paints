'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useDealer } from '@/components/DealerShell';
import { QrScanner } from '@/components/QrScanner';
import { Badge, Button, Card, Input } from '@/components/ui';
import { api, ApiError, deviceId, useApi } from '@/lib/api';
import { dateTime, inr, num } from '@/lib/format';

interface Painter { id: string; name: string; phone: string; city: string; kycStatus: string; status: string; rewardPoints: number }
type Valid = { valid: true; serial: string; batchNumber: string; product: { name: string; sku: string; packSize: string }; cashToPay: number; pointsToCredit: number; painter: { id: string; name: string; phone: string };
  /** Running schemes (active, joined by the painter, approved by this dealer) this product counts toward. */
  runningSchemes?: { id: string; title: string }[] };
type Invalid = { valid: false; code: string; message: string; details?: { redeemedAt?: string; redeemedByPainter?: string; batchNumber?: string } };
interface Receipt {
  receiptNumber: string; scannedAt: string; serial: string; batchNumber: string; product: { name: string; sku: string; packSize: string };
  cashPaid: number; pointsCredited: number; painter: { name: string; phone: string; rewardPointsBalance: number };
  dealer: { code: string; name: string; city: string }; creditNoteNumber: string;
  /** Schemes this scan was added to. */
  schemes?: { id: string; title: string }[];
}

const REJECTION_TITLE: Record<string, string> = {
  invalid_qr: 'Invalid QR', already_redeemed: 'Already redeemed', qr_blocked: 'Coupon blocked', batch_blocked: 'Blocked batch',
  batch_paused: 'Batch paused', batch_expired: 'Coupon expired', region_mismatch: 'Not valid in your territory', painter_not_found: 'Painter not found',
  painter_not_mapped: 'Painter not mapped to you', painter_on_hold: 'Painter on hold', kyc_rejected: 'KYC rejected', dealer_on_hold: 'Dealer account on hold',
};

/** PRD §4.2 #2: select painter → scan → verification card → confirm cash paid → atomic redemption → digital receipt. */
export default function ScanPage() {
  const { dealer } = useDealer();
  const [painter, setPainter] = useState<Painter | null>(null);
  const [result, setResult] = useState<Valid | Invalid | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  // "Add this product's volume to the running scheme?" — YES unless the dealer picks NO.
  const [addToSchemes, setAddToSchemes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [manual, setManual] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');

  // Coarse location for the 50 km geo rule; the scan still works if the dealer declines.
  useEffect(() => {
    navigator.geolocation?.getCurrentPosition((p) => setCoords({ lat: p.coords.latitude, lng: p.coords.longitude }), () => undefined,
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: 10_000 });
  }, []);

  const check = useCallback(async (code: string) => {
    if (!painter || checking) return;
    setChecking(true);
    setError('');
    setConfirmed(false);
    setAddToSchemes(true);
    try {
      setResult(await api<Valid | Invalid>('/dealer/qr/validate', { method: 'POST', body: { tokenOrSerial: code, painterId: painter.id, deviceId: deviceId(), ...(coords ?? {}) } }));
    } catch (e) {
      setError((e as ApiError).code === 'offline' ? 'No internet connection. Try again when you are online.' : (e as Error).message);
    } finally {
      setChecking(false);
    }
  }, [painter, checking, coords]);

  async function redeem() {
    if (!painter || !result?.valid) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ receipt: Receipt }>('/dealer/qr/redeem', {
        method: 'POST',
        body: {
          tokenOrSerial: result.serial, painterId: painter.id, cashConfirmedPaid: true, deviceId: deviceId(), ...(coords ?? {}),
          ...(result.runningSchemes?.length ? { addToSchemes } : {}),
        },
      });
      setReceipt(r.receipt);
      setResult(null);
    } catch (e) {
      const ae = e as ApiError;
      // Someone else redeemed it between the check and the confirm: show the same rejection card.
      setResult({ valid: false, code: ae.code, message: ae.message, details: ae.details as Invalid['details'] });
    } finally {
      setBusy(false);
    }
  }

  const reset = () => { setResult(null); setReceipt(null); setConfirmed(false); setAddToSchemes(true); setManual(''); setError(''); };
  const submitManual = (e: FormEvent) => { e.preventDefault(); if (manual.trim().length >= 4) check(manual.trim().toUpperCase()); };

  if (dealer?.status === 'hold') return <p className="m-4 rounded-2xl bg-rose-50 p-4 text-rose-700">Scanning is blocked while your account is on hold.</p>;
  if (!painter) return <PainterPicker onPick={setPainter} />;

  if (receipt) {
    return (
      <div className="space-y-4 p-4">
        <Card className="overflow-hidden print:border-0">
          <div className="bg-ok px-5 py-4 text-white"><div className="text-sm font-semibold opacity-90">Coupon settled</div><div className="text-2xl font-extrabold">✓ Digital receipt</div></div>
          <dl className="divide-y divide-slate-100 text-sm">
            {[
              ['Receipt no.', <span key="r" className="font-mono text-xs">{receipt.receiptNumber}</span>],
              ['Date & time', dateTime(receipt.scannedAt)],
              ['Painter', `${receipt.painter.name} · ${receipt.painter.phone}`],
              ['Product', `${receipt.product.name} ${receipt.product.packSize}`],
              ['Coupon serial', <span key="s" className="font-mono">{receipt.serial}</span>],
              ['Batch', <span key="b" className="font-mono">{receipt.batchNumber}</span>],
              ['Cash paid to painter', <b key="c" className="font-mono text-base">{inr(receipt.cashPaid)}</b>],
              ['Points credited', <b key="p" className="font-mono">{num(receipt.pointsCredited)} pts (balance {num(receipt.painter.rewardPointsBalance)})</b>],
              ...(receipt.schemes?.length ? [['Added to scheme', receipt.schemes.map((x) => x.title).join(', ')]] : []),
              ['Dealer', `${receipt.dealer.name} (${receipt.dealer.code})`],
              ['Credit note', <span key="cn" className="font-mono">{receipt.creditNoteNumber}</span>],
            ].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between gap-4 px-5 py-2.5"><dt className="text-slate-500">{k}</dt><dd className="text-right">{v}</dd></div>
            ))}
          </dl>
          <p className="px-5 pb-4 text-xs text-slate-500">This digital record is the proof of redemption. No physical coupon needs to be sent to Orion.</p>
        </Card>
        <div className="grid grid-cols-2 gap-2 print:hidden">
          <Button variant="outline" onClick={() => window.print()}>Print receipt</Button>
          <Button onClick={reset}>Scan next</Button>
        </div>
        <Button variant="ghost" block className="print:hidden" onClick={() => { reset(); setPainter(null); }}>Change painter</Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200 shadow-card">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-500">Painter</div>
          <div className="truncate font-bold text-navy">{painter.name}</div>
          <div className="font-mono text-xs text-slate-500">{painter.phone}</div>
        </div>
        <Button variant="outline" className="min-h-10 px-3 text-sm" onClick={() => { reset(); setPainter(null); }}>Change</Button>
      </div>

      {!result && (
        <>
          <QrScanner onCode={check} paused={checking} />
          <form onSubmit={submitManual} className="flex gap-2">
            <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type serial, e.g. ORN-LUX20-…" className="font-mono uppercase" aria-label="Coupon serial" autoCapitalize="characters" />
            <Button type="submit" variant="dark" disabled={checking || manual.trim().length < 4}>Check</Button>
          </form>
        </>
      )}
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error}</p>}

      {result?.valid && (
        <Card className="overflow-hidden ring-2 ring-ok">
          <div className="bg-ok px-5 py-3 font-bold text-white">✓ Genuine Orion coupon</div>
          <div className="space-y-3 p-5">
            <div><div className="text-lg font-bold text-navy">{result.product.name}</div><div className="text-sm text-slate-500">{result.product.packSize} · <span className="font-mono">{result.serial}</span></div></div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-emerald-50 p-3"><div className="text-xs font-semibold text-emerald-800">Cash to pay</div><div className="font-mono text-3xl font-extrabold text-emerald-700">{inr(result.cashToPay)}</div></div>
              <div className="rounded-2xl bg-amber-50 p-3"><div className="text-xs font-semibold text-amber-800">Points to credit</div><div className="font-mono text-3xl font-extrabold text-amber-700">{num(result.pointsToCredit)}</div></div>
            </div>
            {result.runningSchemes && result.runningSchemes.length > 0 && (
              <div role="radiogroup" aria-label="Add this product's volume to the running scheme?" className="rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200">
                <div className="font-semibold text-navy">Add this product&apos;s volume to the running scheme?</div>
                <ul className="mt-1 space-y-0.5 text-sm text-slate-700">
                  {result.runningSchemes.map((x) => <li key={x.id}>🎯 {x.title}</li>)}
                </ul>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {([true, false] as const).map((v) => (
                    <button key={String(v)} type="button" role="radio" aria-checked={addToSchemes === v} onClick={() => setAddToSchemes(v)}
                      className={`min-h-12 rounded-xl text-base font-bold ring-2 transition ${addToSchemes === v
                        ? v ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-slate-700 text-white ring-slate-700'
                        : 'bg-white text-slate-600 ring-slate-200'}`}>
                      {v ? 'YES' : 'NO'}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  {addToSchemes ? 'This scan will count toward the scheme target.' : 'This scan will not count toward the scheme. Cash and points are paid as usual.'}
                </p>
              </div>
            )}
            <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-6 w-6 shrink-0 accent-emerald-600" />
              <span className="font-semibold text-navy">I confirm I have paid {inr(result.cashToPay)} cash to {result.painter.name}</span>
            </label>
            <Button block disabled={!confirmed || busy} onClick={redeem}>{busy ? 'Settling…' : 'Confirm & credit points'}</Button>
            <Button block variant="ghost" onClick={reset}>Cancel</Button>
          </div>
        </Card>
      )}

      {result && !result.valid && (
        <Card className="overflow-hidden ring-2 ring-bad">
          <div className="bg-bad px-5 py-3 font-bold text-white">✕ {REJECTION_TITLE[result.code] ?? 'Cannot redeem'}</div>
          <div className="space-y-3 p-5">
            <p className="text-navy">{result.message}</p>
            {result.code === 'already_redeemed' && result.details?.redeemedAt && (
              <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">Redeemed on {dateTime(result.details.redeemedAt)}{result.details.redeemedByPainter ? ` for ${result.details.redeemedByPainter}` : ''}.</p>
            )}
            <p className="text-sm text-slate-500">Do not pay cash for this coupon.</p>
            <Button block onClick={reset}>Scan another coupon</Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function PainterPicker({ onPick }: { onPick: (p: Painter) => void }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 250); return () => clearTimeout(t); }, [search]);
  const { data } = useApi<{ painters: Painter[] }>(`/dealer/painters${q ? `?search=${encodeURIComponent(q)}` : ''}`);
  return (
    <div className="space-y-3 p-4">
      <h1 className="page-title">Who brought the coupon?</h1>
      <Input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search painter by name or mobile" aria-label="Search painter" />
      <ul className="space-y-2">
        {data?.painters.map((p) => {
          const blocked = p.status !== 'active' || p.kycStatus === 'rejected';
          return (
            <li key={p.id}>
              <button onClick={() => onPick(p)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-slate-200 shadow-card active:ring-amber-brand">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-navy text-sm font-bold text-mango">{p.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-navy">{p.name}</span><span className="block font-mono text-xs text-slate-500">{p.phone} · {p.city}</span></span>
                {blocked ? <Badge tone="bad">{p.status !== 'active' ? 'On hold' : 'KYC rejected'}</Badge> : p.kycStatus === 'pending' ? <Badge tone="warn">KYC pending</Badge> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {data && data.painters.length === 0 && <p className="py-8 text-center text-slate-500">No painters found. Add them under Painters.</p>}
    </div>
  );
}
