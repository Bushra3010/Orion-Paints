'use client';

import { useState, type FormEvent } from 'react';
import { useStaff } from '@/components/session';
import { Alert, Button, Card, Field, Input, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';

export default function ChangePasswordPage() {
  const user = useStaff();
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (f.next !== f.confirm) return setError('The two new passwords do not match');
    setBusy(true);
    setError('');
    try {
      await api('/admin/me/password', { method: 'POST', body: { currentPassword: f.current, newPassword: f.next } });
      // Full reload so the session profile (and the unlocked menu) is fetched afresh.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Change password" subtitle={user?.email} />
      <Card className="max-w-md p-5">
        {user?.must_change_password && (
          <div className="mb-4"><Alert tone="warn">Your password was set by an administrator. Choose your own password to continue.</Alert></div>
        )}
        <form onSubmit={submit} className="space-y-3">
          {error && <Alert>{error}</Alert>}
          <Field label={user?.must_change_password ? 'Temporary password' : 'Current password'}>
            <Input type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF((x) => ({ ...x, current: e.target.value }))} />
          </Field>
          <Field label="New password" hint="At least 10 characters, with letters and a number">
            <Input type="password" required minLength={10} autoComplete="new-password" value={f.next} onChange={(e) => setF((x) => ({ ...x, next: e.target.value }))} />
          </Field>
          <Field label="Repeat new password">
            <Input type="password" required minLength={10} autoComplete="new-password" value={f.confirm} onChange={(e) => setF((x) => ({ ...x, confirm: e.target.value }))} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</Button>
        </form>
      </Card>
    </>
  );
}
