'use client';

import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input } from '@/components/ui';

export function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
        <div className="grid h-10 w-10 place-items-center rounded-lg bg-mango text-lg font-black text-navy">O</div>
      </div>
      <div>
        <h2 className="text-2xl font-bold text-navy">Sign in</h2>
        <p className="mt-1 text-slate-500">Use your Orion HQ staff account.</p>
      </div>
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
