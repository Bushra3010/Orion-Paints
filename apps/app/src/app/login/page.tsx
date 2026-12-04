'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, Field, Input } from '@/components/ui';
import { deviceId } from '@/lib/api';
import { useT } from '@/lib/i18n';

const clean = (s: string) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');

/**
 * Seeded demo dealer and painters (`npm run seed` + `npm run seed:demo`). Shown in development and in the public demo build, where the API returns
 * the OTP in its response, so one tap signs in without an SMS gateway. Never rendered in a production build.
 */
const ALL_DEMO_ACCOUNTS = [
  { phone: '9000000001', name: 'Shree Balaji Paints (dealer)', note: 'Dealer mode · scanner, painters, ledger, orders' },
  { phone: '9000000112', name: 'Sanjay Das', note: 'Painter · Kawach card active · policy PDF' },
  { phone: '9000000011', name: 'Mohan Lal Saini', note: 'Not enrolled in Kawach · 2,950 pts' },
  { phone: '9000000104', name: 'Manoj Gupta', note: 'Kawach application with insurer' },
  { phone: '9000000012', name: 'Imran Khan', note: 'KYC pending' },
];
/** The static UI demo (no API) has one recorded dealer and one recorded painter. */
const DEMO_ACCOUNTS = process.env.NEXT_PUBLIC_DEMO_STATIC === 'true' ? ALL_DEMO_ACCOUNTS.slice(0, 2) : ALL_DEMO_ACCOUNTS;
// Development, or a public demo build (NEXT_PUBLIC_DEMO_MODE=true at build time, while no SMS gateway is connected).
const SHOW_DEMO = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_DEMO_MODE === 'true' || process.env.NEXT_PUBLIC_DEMO_STATIC === 'true';
const DEMO_STATIC = process.env.NEXT_PUBLIC_DEMO_STATIC === 'true';

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | false>(false);

  async function post(url: string, body: unknown) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r) throw new Error(t('common.offline'));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.code === 'api_unreachable' ? t('common.offline') : data?.error?.details?.[0]?.message ?? data?.error?.message ?? 'Something went wrong');
    return data;
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    setBusy('send');
    setError('');
    try {
      const d = await post('/bff/auth/otp/send', { phone: clean(phone) });
      setDevOtp(d.devOtp ?? null);
      setOtp('');
      setStep('otp');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy('verify');
    setError('');
    try {
      await post('/bff/auth/otp/verify', { phone: clean(phone), otp, deviceId: deviceId() });
      router.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  /** Development shortcut: request an OTP and verify it with the dev OTP the API returns. */
  async function demoSignIn(demoPhone: string) {
    setBusy(demoPhone);
    setError('');
    try {
      const d = await post('/bff/auth/otp/send', { phone: demoPhone });
      if (!d.devOtp) throw new Error('Demo sign-in needs the API running in development mode.');
      await post('/bff/auth/otp/verify', { phone: demoPhone, otp: d.devOtp, deviceId: deviceId() });
      router.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="relative min-h-dvh overflow-hidden bg-navy px-4 py-10 text-white">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-amber-brand/35 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -left-24 top-1/2 h-72 w-72 rounded-full bg-mango/15 blur-3xl" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-1.5 bg-brand" />
      <div className="relative mx-auto flex w-full max-w-md flex-col">
        <div className="mb-8 flex items-center gap-3">
          <div aria-hidden className="grid h-12 w-12 place-items-center rounded-2xl bg-brand text-xl font-black text-navy shadow-[0_10px_24px_-8px_rgb(255_106_0/0.8)]">O</div>
          <div>
            <div className="text-xl font-black leading-tight tracking-tight">Orion Paints</div>
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-mango">Painter · Dealer</div>
          </div>
        </div>

        <h1 className="text-3xl font-black tracking-tight">{t('login.title')}</h1>
        <div aria-hidden className="mt-2 h-1 w-12 rounded-full bg-brand" />
        <p className="mt-3 text-white/75">{t('login.subtitle')}</p>

        <div className="mt-6 rounded-3xl bg-white p-5 text-ink shadow-[0_30px_60px_-20px_rgb(0_0_0/0.6)] ring-1 ring-white/10">
          {step === 'phone' ? (
            <form onSubmit={send} className="space-y-4">
              <Field label={t('login.phone')}>
                <div className="flex items-stretch gap-2">
                  <span className="grid min-h-12 place-items-center rounded-2xl bg-navy px-3 font-mono font-bold text-mango">+91</span>
                  <Input type="tel" inputMode="numeric" autoComplete="tel-national" required autoFocus value={phone}
                    onChange={(e) => setPhone(e.target.value)} placeholder="98XXXXXXXX" className="font-mono text-lg tracking-wider" />
                </div>
              </Field>
              {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
              <Button type="submit" block disabled={Boolean(busy) || clean(phone).length < 10}>{busy === 'send' ? '…' : t('login.sendOtp')}</Button>
              <p className="text-center text-xs text-slate-500">{t('login.help')}</p>
            </form>
          ) : (
            <form onSubmit={verify} className="space-y-4">
              <p className="text-sm text-slate-600">{t('login.otpSent', { phone: `+91 ${clean(phone)}` })}</p>
              {devOtp && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">{t('login.devOtp', { otp: devOtp })}</p>}
              <Field label={t('login.otp')}>
                <Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} className="text-center font-mono text-2xl tracking-[0.5em]" />
              </Field>
              {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
              <Button type="submit" block disabled={Boolean(busy) || otp.length !== 6}>{t('login.verify')}</Button>
              <div className="flex justify-between">
                <Button type="button" variant="ghost" onClick={() => { setStep('phone'); setError(''); }}>{t('login.changeNumber')}</Button>
                <Button type="button" variant="ghost" disabled={Boolean(busy)} onClick={() => send()}>{t('login.resend')}</Button>
              </div>
            </form>
          )}
        </div>

        {SHOW_DEMO && step === 'phone' && (
          <section className="mt-6 rounded-3xl bg-white/[0.06] p-4 ring-1 ring-white/10 backdrop-blur" aria-labelledby="demo-title">
            <div className="flex items-center justify-between">
              <h2 id="demo-title" className="font-bold">Demo accounts</h2>
              <span className="rounded-full bg-mango/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-mango">{DEMO_STATIC ? 'Demo' : 'Dev only'}</span>
            </div>
            <p className="mt-1 text-xs text-white/65">{DEMO_STATIC ? 'Tap an account to explore with sample data. OTP is 123456; nothing is saved.' : 'Tap to sign in with seeded test data. Not shown in production.'}</p>
            <ul className="mt-3 space-y-2">
              {DEMO_ACCOUNTS.map((a) => (
                <li key={a.phone}>
                  <button onClick={() => demoSignIn(a.phone)} disabled={Boolean(busy)}
                    className="press flex min-h-14 w-full items-center gap-3 rounded-2xl bg-white/10 px-3 py-2 text-left ring-1 ring-transparent hover:bg-white/15 hover:ring-amber-brand/50 focus-visible:outline-3 focus-visible:outline-mango disabled:opacity-60">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand text-sm font-black text-navy">
                      {a.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{a.name}</span>
                      <span className="block truncate text-xs text-white/65">{a.note}</span>
                    </span>
                    <span className="font-mono text-xs text-white/60">{busy === a.phone ? 'Signing in…' : a.phone}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
