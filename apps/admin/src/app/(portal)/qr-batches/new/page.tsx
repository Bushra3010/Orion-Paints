'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, buttonClass, Card, Field, Input, PageHeader, Select, Spinner, toast } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatINR, formatNum } from '@/lib/format';
import { REGIONS, type Batch, type Product } from '@/lib/types';

// Local calendar date (not UTC) so an IST evening doesn't default to tomorrow/yesterday.
const today = () => new Date().toLocaleDateString('en-CA');
const plusYears = (d: string, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
const CODE = /^[A-Za-z0-9-]+$/;

export default function NewBatchPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [productId, setProductId] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [qty, setQty] = useState(1000);
  const [cashOverride, setCashOverride] = useState('');
  const [pointsOverride, setPointsOverride] = useState('');
  const [prefix, setPrefix] = useState('');
  // Date defaults are filled when a product is picked (not at render, which also runs at build time).
  const [mfgDate, setMfgDate] = useState('');
  const [expDate, setExpDate] = useState('');
  const [region, setRegion] = useState('All India');
  const [campaign, setCampaign] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ products: Product[] }>('/admin/products?active=true')
      .then((r) => setProducts(r.products.filter((p) => p.eligibleLoyalty)))
      .catch((e) => setError(e.message));
  }, []);

  const product = products?.find((p) => p.id === productId);

  const cash = cashOverride === '' ? product?.defaultCashValue ?? 0 : Number(cashOverride);
  const points = pointsOverride === '' ? product?.defaultPointsValue ?? 0 : Number(pointsOverride);
  const width = Math.max(4, String(qty || 0).length);
  const sample = (n: number) => `${prefix || 'PREFIX'}-${batchNumber.toUpperCase() || 'BATCH'}-${String(n).padStart(width, '0')}`;
  const problems = useMemo(() => {
    const p: string[] = [];
    if (batchNumber && !CODE.test(batchNumber)) p.push('Batch number may only contain letters, digits and hyphens.');
    if (prefix && !CODE.test(prefix)) p.push('QR prefix may only contain letters, digits and hyphens.');
    if (mfgDate && expDate && expDate <= mfgDate) p.push('Expiry date must be after the manufacturing date.');
    if (qty > 200_000) p.push('Maximum 2,00,000 codes per batch.');
    if (sample(qty).length > 64) p.push('Prefix + batch number is too long for a printable serial.');
    return p;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchNumber, prefix, expDate, mfgDate, qty]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!product || problems.length) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ batch: Batch }>('/admin/qr-batches', {
        method: 'POST',
        body: {
          productId, batchNumber, totalQrCount: qty, mfgDate, expDate, region, prefix,
          campaign: campaign || null, notes: notes || null,
          ...(cashOverride !== '' ? { cashValuePerQr: Number(cashOverride) } : {}),
          ...(pointsOverride !== '' ? { pointsPerQr: Number(pointsOverride) } : {}),
        },
      });
      toast(`Batch ${r.batch.batchNumber} generated: ${formatNum(r.batch.totalQrCount)} codes`);
      router.push('/qr-batches');
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'duplicate' ? `Batch number ${batchNumber.toUpperCase()} already exists.` : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!products) return error ? <Alert>{error}</Alert> : <Spinner />;

  return (
    <>
      <PageHeader title="Generate New QR Batch" subtitle="Each code is a unique, server-signed coupon. Reward values are never printed in the QR." actions={<Link href="/qr-batches" className={buttonClass()}>Cancel</Link>} />
      <form onSubmit={submit} className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {error && <Alert>{error}</Alert>}
          <Card title="1 · Select product">
            <div className="space-y-4 p-4">
              <Field label="Active, loyalty-eligible SKU">
                <Select required value={productId} onChange={(e) => {
                  const id = e.target.value;
                  setProductId(id);
                  setCashOverride('');
                  setPointsOverride('');
                  const sku = products.find((p) => p.id === id)?.sku;
                  if (sku) setPrefix(`ORN-${sku}`);
                  if (!mfgDate) {
                    setMfgDate(today());
                    setExpDate(plusYears(today(), 2));
                  }
                }}>
                  <option value="">Choose a product…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}{p.base ? ` · ${p.base}` : ''} ({p.packSize})</option>)}
                </Select>
              </Field>
              {product && (
                <dl className="grid grid-cols-2 gap-3 rounded-md bg-slate-50 p-3 text-xs sm:grid-cols-3">
                  {[
                    ['SKU code', product.sku], ['Pack size', product.packSize], ['MRP', product.mrp > 0 ? formatINR(product.mrp, true) : '—'],
                    ['Dealer price', formatINR(product.dealerPrice, true)], ['Default cash', formatINR(product.defaultCashValue)], ['Default points', `${formatNum(product.defaultPointsValue)} Pts`],
                  ].map(([k, v]) => (
                    <div key={k}><dt className="text-slate-500">{k}</dt><dd className="mt-0.5 font-mono font-semibold text-ink">{v}</dd></div>
                  ))}
                </dl>
              )}
            </div>
          </Card>

          <Card title="2 · Configure batch">
            <fieldset disabled={!product} className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 disabled:opacity-60">
              <Field label="Batch number" hint="Printed in every serial, e.g. 2611A">
                <Input required maxLength={24} value={batchNumber} onChange={(e) => setBatchNumber(e.target.value.toUpperCase())} className="font-mono" />
              </Field>
              <Field label="QR quantity">
                <Input required type="number" min={1} max={200000} value={qty || ''} onChange={(e) => setQty(Number(e.target.value))} />
              </Field>
              <Field label="Cash value override (₹)" hint={product ? `Leave blank for default ${formatINR(product.defaultCashValue)}` : undefined}>
                <Input type="number" min={0} step="0.01" value={cashOverride} onChange={(e) => setCashOverride(e.target.value)} />
              </Field>
              <Field label="Points override" hint={product ? `Leave blank for default ${formatNum(product.defaultPointsValue)}` : undefined}>
                <Input type="number" min={0} step={1} value={pointsOverride} onChange={(e) => setPointsOverride(e.target.value)} />
              </Field>
              <Field label="Mfg date"><Input required type="date" value={mfgDate} onChange={(e) => setMfgDate(e.target.value)} /></Field>
              <Field label="Expiry date" hint="Coupons are refused at counters after this date"><Input required type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} /></Field>
              <Field label="Applicable territory" hint="Dealers outside this region cannot redeem">
                <Select value={region} onChange={(e) => setRegion(e.target.value)}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</Select>
              </Field>
              <Field label="Campaign tag"><Input maxLength={120} value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="e.g. Diwali Dhamaka 2026" /></Field>
              <Field label="QR prefix" hint="Auto-filled from SKU"><Input required maxLength={24} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} className="font-mono" /></Field>
              <Field label="Internal notes"><Input maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            </fieldset>
          </Card>
        </div>

        <div className="xl:sticky xl:top-6 xl:self-start">
          <Card title="3 · Summary">
            <div className="space-y-4 p-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total cash liability</div>
                <div className="font-mono text-3xl font-bold text-navy">{formatINR(cash * (qty || 0), true)}</div>
                <div className="text-xs text-slate-500">{formatNum(qty || 0)} × {formatINR(cash)} if every coupon is redeemed</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total loyalty points</div>
                <div className="font-mono text-xl font-bold text-orange-ink">{formatNum(points * (qty || 0))} Pts</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Serial range</div>
                <div className="mt-1 break-all rounded bg-slate-50 p-2 font-mono text-xs">{sample(1)}<br />…<br />{sample(qty || 1)}</div>
              </div>
              {problems.length > 0 && <Alert tone="warn">{problems.map((p) => <div key={p}>{p}</div>)}</Alert>}
              <Button type="submit" variant="primary" className="w-full" disabled={!product || busy || problems.length > 0}>
                {busy ? `Generating ${formatNum(qty)} codes…` : `4 · Generate ${formatNum(qty || 0)} QR codes`}
              </Button>
              <p className="text-xs text-slate-500">New batches start <strong>active</strong>. Pause the batch from the list until stickers are on buckets if you prefer.</p>
            </div>
          </Card>
        </div>
      </form>
    </>
  );
}
