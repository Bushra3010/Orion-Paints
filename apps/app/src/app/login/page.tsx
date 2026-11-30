'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, Field, Input, LangSwitch } from '@/components/ui';
import { deviceId } from '@/lib/api';
import { useT } from '@/lib/i18n';

const clean = (s: string) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');

export default function LoginPage() {
  const t = useT();
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function post(url: string, body: unknown) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (!r) throw new Error(t('common.offline'));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error?.code === 'api_unreachable' ? t('common.offline') : data?.error?.details?.[0]?.message ?? data?.error?.message ?? 'Error');
    return data;
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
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
    setBusy(true);
    setError('');
    try {
      await post('/bff/auth/otp/verify', { phone: clean(phone), otp, deviceId: deviceId() });
      router.replace('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-navy text-white">
      <div className="flex justify-end p-4"><LangSwitch dark /></div>
      <div className="flex flex-1 flex-col justify-center px-6 pb-16">
        <div className="mb-8 flex items-center gap-3">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-mango text-2xl font-black text-navy">O</div>
          <div>
            <div className="text-2xl font-extrabold">Orion Paints</div>
            <div className="text-xs font-bold uppercase tracking-[0.18em] text-mango">Painter · Dealer</div>
          </div>
        </div>
        <h1 className="text-2xl font-bold">{t('login.title')}</h1>
        <p className="mt-1 text-white/70">{t('login.subtitle')}</p>

        <div className="mt-8 rounded-3xl bg-white p-5 text-ink">
          {step === 'phone' ? (
            <form onSubmit={send} className="space-y-4">
              <Field label={t('login.phone')}>
                <div className="flex items-center gap-2">
                  <span className="grid min-h-12 place-items-center rounded-xl bg-slate-100 px-3 font-mono font-semibold text-slate-600">+91</span>
                  <Input type="tel" inputMode="numeric" autoComplete="tel-national" required autoFocus value={phone}
                    onChange={(e) => setPhone(e.target.value)} placeholder="98XXXXXXXX" className="font-mono text-lg tracking-wider" />
                </div>
              </Field>
              {error && <p role="alert" className="text-sm font-semibold text-bad">{error}</p>}
              <Button type="submit" block disabled={busy || clean(phone).length < 10}>{t('login.sendOtp')}</Button>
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
              {error && <p role="alert" className="text-sm font-semibold text-bad">{error}</p>}
              <Button type="submit" block disabled={busy || otp.length !== 6}>{t('login.verify')}</Button>
              <div className="flex justify-between">
                <Button type="button" variant="ghost" onClick={() => { setStep('phone'); setError(''); }}>{t('login.changeNumber')}</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => send()}>{t('login.resend')}</Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
