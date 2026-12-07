'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan, useStaff } from '@/components/session';
import { Alert, Badge, Button, Card, ConfirmDialog, CopyButton, Empty, Input, Modal, PageHeader, Spinner, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatINR } from '@/lib/format';
import { StaffForm } from './StaffForm';
import { MODULE_LABEL, SALESMAN_DEPARTMENT, type Meta, type StaffMember } from './shared';

export default function StaffPage() {
  const can = useCan();
  const me = useStaff();
  const [search, setSearch] = useState('');
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<StaffMember | 'new' | null>(null);
  const [secret, setSecret] = useState<{ name: string; email: string; password: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'disable' | 'enable' | 'reset'; s: StaffMember } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (search.trim()) q.set('search', search.trim());
      setStaff((await api<{ staff: StaffMember[] }>(`/admin/staff?${q}`)).staff);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => { api<Meta>('/admin/staff/meta').then(setMeta).catch((e) => setError(e.message)); }, []);

  async function act() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.kind === 'reset') {
        const r = await api<{ temporaryPassword: string }>(`/admin/staff/${confirm.s.id}/reset-password`, { method: 'POST' });
        setSecret({ name: confirm.s.name, email: confirm.s.email, password: r.temporaryPassword });
      } else {
        await api(`/admin/staff/${confirm.s.id}/status`, { method: 'PATCH', body: { status: confirm.kind === 'disable' ? 'disabled' : 'active' } });
        toast(confirm.kind === 'disable' ? `${confirm.s.name} disabled and signed out` : `${confirm.s.name} re-enabled`);
      }
      setConfirm(null);
      load();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const edit = can('staff', 'edit');
  const summary = (s: StaffMember) => Object.entries(s.permissions ?? {})
    .map(([m, acts]) => `${MODULE_LABEL[m] ?? m}: ${Object.keys(acts ?? {}).join('/')}`).join(' · ');

  return (
    <>
      <PageHeader title="RBAC & Staff" subtitle="HQ staff accounts, departments, region restriction, salesman districts, INR approval limits and the permission matrix"
        actions={edit && <Button variant="primary" disabled={!meta} onClick={() => setEditing('new')}>+ Add staff member</Button>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <Card>
        <div className="flex gap-2 p-3">
          <Input placeholder="Name, email, department or district…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" aria-label="Search staff" />
          {staff && <span className="ml-auto self-center text-xs text-slate-500">{staff.length} people</span>}
        </div>
        {!staff ? <Spinner /> : staff.length === 0 ? <Empty>No staff found.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr><th className={th}>Person</th><th className={th}>Department · role</th><th className={th}>Region</th><th className={`${th} text-right`}>CN approval limit</th><th className={th}>Access</th><th className={th}>Last sign-in</th><th className={th}>Status</th><th className={th} /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staff.map((s) => (
                  <tr key={s.id} className={s.status === 'disabled' ? 'opacity-60' : ''}>
                    <td className={`${td} min-w-48`}><div className="font-medium text-navy">{s.name}{s.id === me?.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}</div><div className="text-xs text-slate-500">{s.email}</div></td>
                    <td className={`${td} text-xs`}>
                      {s.department}<div className="text-slate-500">{s.roleName}</div>
                      {s.department === SALESMAN_DEPARTMENT && (
                        <div className="mt-1 max-w-64 text-[11px] text-slate-600">
                          <span title={s.districts.join(', ')}>{s.districts.length ? s.districts.join(', ') : 'No districts yet'}</span>
                          <div className="font-semibold text-navy">{s.dealerCount} dealer{s.dealerCount === 1 ? '' : 's'}</div>
                        </div>
                      )}
                    </td>
                    <td className={`${td} text-xs`}>{s.region === 'All India' ? 'All India' : <Badge tone="info">{s.region}</Badge>}</td>
                    <td className={`${td} text-right font-mono`}>{s.approvalLimit ? formatINR(s.approvalLimit, true) : '—'}</td>
                    <td className={`${td} max-w-80 text-[11px] text-slate-600`}><div className="line-clamp-2" title={summary(s)}>{summary(s) || 'No access'}</div></td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{s.lastLoginAt ? formatDateTime(s.lastLoginAt) : 'Never'}{s.mustChangePassword && <div className="text-amber-700">Must set password</div>}</td>
                    <td className={td}><Badge tone={s.status === 'active' ? 'ok' : 'neutral'}>{s.status}</Badge></td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      {edit && s.id !== me?.id && (
                        <div className="flex justify-end gap-1">
                          {s.status === 'active' && <Button size="sm" onClick={() => setEditing(s)}>Edit</Button>}
                          {s.status === 'active' && <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'reset', s })}>Reset password</Button>}
                          <Button size="sm" variant="ghost" className={s.status === 'active' ? 'text-bad' : ''} onClick={() => setConfirm({ kind: s.status === 'active' ? 'disable' : 'enable', s })}>
                            {s.status === 'active' ? 'Disable' : 'Enable'}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && meta && (
        <StaffForm meta={meta} member={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSaved={(created) => { setEditing(null); load(); if (created) setSecret(created); }} />
      )}
      <ConfirmDialog open={Boolean(confirm)} busy={busy} onClose={() => setConfirm(null)} onConfirm={act}
        tone={confirm?.kind === 'enable' ? 'primary' : 'danger'}
        title={confirm?.kind === 'reset' ? `Reset ${confirm.s.name}'s password?` : confirm?.kind === 'disable' ? `Disable ${confirm?.s.name}?` : `Re-enable ${confirm?.s.name}?`}
        confirmLabel={confirm?.kind === 'reset' ? 'Reset password' : confirm?.kind === 'disable' ? 'Disable account' : 'Enable account'}
        message={confirm?.kind === 'reset' ? 'A one-time password is generated and every session of this person is signed out. They must choose a new password at sign-in.'
          : confirm?.kind === 'disable' ? 'They are signed out everywhere immediately and cannot sign in. Their history and approvals stay in the audit log.'
          : 'They can sign in again with their existing password.'} />
      <Modal open={Boolean(secret)} title="One-time password" onClose={() => setSecret(null)} footer={<Button variant="primary" onClick={() => setSecret(null)}>Done</Button>}>
        {secret && (
          <div className="space-y-3 text-sm">
            <p>Give this to <b>{secret.name}</b> ({secret.email}) privately. It is shown only now; they must change it at first sign-in.</p>
            <div className="flex items-center justify-between rounded-md bg-slate-100 px-3 py-2 font-mono text-base"><span>{secret.password}</span><CopyButton value={secret.password} /></div>
          </div>
        )}
      </Modal>
    </>
  );
}
