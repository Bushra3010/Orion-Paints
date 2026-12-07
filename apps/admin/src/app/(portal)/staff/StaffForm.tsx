'use client';

import { useState, type FormEvent } from 'react';
import { useStaff } from '@/components/session';
import { Alert, Button, Field, Input, Modal, Select, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { DistrictPicker } from './DistrictPicker';
import { MODULE_LABEL, SALESMAN_DEPARTMENT, type Meta, type Perms, type StaffMember } from './shared';

export function StaffForm({ meta, member, onClose, onSaved }: {
  meta: Meta; member: StaffMember | null; onClose: () => void; onSaved: (created?: { name: string; email: string; password: string }) => void;
}) {
  const me = useStaff();
  const start = member ?? { name: '', email: '', department: meta.departments[0], region: 'All India', ...meta.templates[meta.departments[0]] };
  const [f, setF] = useState({ name: start.name, email: start.email, department: start.department, roleName: start.roleName,
    region: start.region, approvalLimit: String(start.approvalLimit ?? 0) });
  const [perms, setPerms] = useState<Perms>(structuredClone(start.permissions ?? {}));
  const [districts, setDistricts] = useState<string[]>(member?.districts ?? []);
  const isSalesman = f.department === SALESMAN_DEPARTMENT;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mine = (m: string, a: string) => Boolean(me?.permissions?.[m as keyof typeof me.permissions]?.[a as 'view']);
  const has = (m: string, a: string) => Boolean(perms[m]?.[a]);
  const toggle = (m: string, a: string) => setPerms((p) => {
    const next = structuredClone(p);
    next[m] = { ...(next[m] ?? {}) };
    if (next[m][a]) delete next[m][a];
    else next[m][a] = true;
    // Any action implies view.
    if (a !== 'view' && next[m][a]) next[m].view = true;
    if (!Object.keys(next[m]).length) delete next[m];
    return next;
  });

  function applyTemplate(dept: string) {
    const t = meta.templates[dept];
    setF((x) => ({ ...x, department: dept, roleName: t.roleName, approvalLimit: String(t.approvalLimit) }));
    setPerms(structuredClone(t.permissions));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body = { name: f.name, department: f.department, roleName: f.roleName, region: f.region, approvalLimit: Number(f.approvalLimit), permissions: perms,
      // Only salesmen cover districts; moving someone out of Salesman releases theirs on the server.
      ...(isSalesman ? { districts } : {}) };
    try {
      if (member) {
        await api(`/admin/staff/${member.id}`, { method: 'PATCH', body });
        toast(`${f.name} updated`);
        onSaved();
      } else {
        const r = await api<{ temporaryPassword: string }>('/admin/staff', { method: 'POST', body: { ...body, email: f.email } });
        onSaved({ name: f.name, email: f.email, password: r.temporaryPassword });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={member ? `Edit ${member.name}` : 'Add staff member'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="staff-form" disabled={busy}>{busy ? 'Saving…' : member ? 'Save changes' : 'Create account'}</Button>
      </>
    }>
      <form id="staff-form" onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Full name"><Input required minLength={2} value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
          <Field label="Work email (sign-in)"><Input required type="email" value={f.email} disabled={Boolean(member)} onChange={(e) => setF((x) => ({ ...x, email: e.target.value }))} /></Field>
          <Field label="Department" hint={member ? undefined : 'Choosing a department fills in a starting role, limit and permissions'}>
            <Select value={f.department} onChange={(e) => (member ? setF((x) => ({ ...x, department: e.target.value })) : applyTemplate(e.target.value))}>
              {meta.departments.map((d) => <option key={d}>{d}</option>)}
            </Select>
          </Field>
          <Field label="Role title"><Input required minLength={2} value={f.roleName} onChange={(e) => setF((x) => ({ ...x, roleName: e.target.value }))} /></Field>
          <Field label="Region restriction" hint="Restricted staff only see dealers, painters, credit notes and alerts in that region">
            <Select value={f.region} onChange={(e) => setF((x) => ({ ...x, region: e.target.value }))}>{meta.regions.map((r) => <option key={r}>{r}</option>)}</Select>
          </Field>
          <Field label="INR approval limit (credit notes)" hint={`Up to your own limit (₹${(me?.approval_limit ?? 0).toLocaleString('en-IN')})`}>
            <Input type="number" min={0} step="0.01" value={f.approvalLimit} onChange={(e) => setF((x) => ({ ...x, approvalLimit: e.target.value }))} className="font-mono" />
          </Field>
        </div>

        {isSalesman && <DistrictPicker userId={member?.id ?? null} value={districts} onChange={setDistricts} />}

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">Permission matrix</span>
            <span className="text-[11px] text-slate-500">Greyed boxes are permissions you do not hold, so you cannot grant them.</span>
          </div>
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2 text-left">Module</th>{meta.actions.map((a) => <th key={a} className="px-3 py-2 text-center">{a}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {meta.modules.map((m) => (
                  <tr key={m}>
                    <td className="px-3 py-1.5 font-medium">{MODULE_LABEL[m] ?? m}</td>
                    {meta.actions.map((a) => (
                      <td key={a} className="px-3 py-1.5 text-center">
                        <input type="checkbox" aria-label={`${MODULE_LABEL[m] ?? m} ${a}`} checked={has(m, a)} disabled={!mine(m, a) && !has(m, a)}
                          onChange={() => toggle(m, a)} className="h-4 w-4 accent-amber-600 disabled:opacity-30" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {!member && <p className="text-xs text-slate-500">A one-time password is shown after saving. The person must choose their own password at first sign-in.</p>}
      </form>
    </Modal>
  );
}
