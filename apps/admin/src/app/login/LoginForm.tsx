'use client';

import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';
import logoMark from '@/assets/logo-mark.webp';

/** Public UI demo build: no real accounts; any sign-in opens the demo HQ admin (sample data only). */
const DEMO = process.env.NEXT_PUBLIC_DEMO_STATIC === 'true';

export function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState(DEMO ? 'demo@orionpaints.in' : '');
  const [password, setPassword] = useState(DEMO ? 'demo-password' : '');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/bff/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, ...(needTotp ? { totpCode: totp } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error?.code === 'totp_required') {
          setNeedTotp(true);
          return;
        }
        setError(data.error?.code === 'validation_error' ? 'Enter a valid email and password.' : data.error?.message ?? 'Login failed');
        return;
      }
      // Only same-site paths: blocks open redirects such as //evil.com or /\evil.com.
      const next = params.get('next');
      window.location.href = next && /^\/(?![/\\])/.test(next) ? next : '/';
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-4">
      <div className="mb-6 lg:hidden">
        <Image src={logoMark} alt="" unoptimized className="h-12 w-12 shrink-0" />
      </div>
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight text-navy">Sign in</h2>
        <div aria-hidden className="mt-1.5 h-1 w-10 rounded-full bg-brand" />
        <p className="mt-2 text-slate-600">Use your Orion HQ staff account.</p>
      </div>
      {DEMO && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <b>Demo</b>: the demo login is filled in. Click <b>Sign in</b> to explore with sample data. Changes are not saved.
        </div>
      )}
      {error && <Alert>{error}</Alert>}
      <Field label="Work email">
        <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={needTotp} />
      </Field>
      <Field label="Password">
        <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={needTotp} />
      </Field>
      {needTotp && (
        <Field label="Authenticator code" hint="6-digit code from your authenticator app">
          <Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} className="font-mono tracking-[0.3em]" />
        </Field>
      )}
      <Button type="submit" variant="primary" className="w-full" disabled={busy}>
        {busy ? 'Signing in…' : needTotp ? 'Verify & sign in' : 'Sign in'}
      </Button>
    </form>
  );
}
