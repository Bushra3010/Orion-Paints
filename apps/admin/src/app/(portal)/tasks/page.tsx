'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useCan, useStaff } from '@/components/session';
import { Alert, Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, statusTone, Tabs, td, th, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { TASK_TYPE_LABEL, type SalesTask, type TaskType } from '@/lib/types';

type Filter = 'open' | 'overdue' | 'completed' | 'cancelled' | 'all';
interface SalesmanRow { id: string; name: string; pending: number; inProgress: number; overdue: number; completed30d: number; lastUpdateAt: string | null }
interface ListResponse { tasks: SalesTask[]; salesmen: SalesmanRow[]; taskTypes: TaskType[] }

const STATUS_LABEL: Record<string, string> = { pending: 'Pending', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };

/** Salesman task assignment & updates: HQ assigns and monitors; a salesman sees and updates only their own tasks. */
export default function TasksPage() {
  const can = useCan();
  const staff = useStaff();
  const isSalesman = Boolean(staff?.is_salesman);
  const canAssign = !isSalesman && can('tasks', 'edit');
  const [filter, setFilter] = useState<Filter>('open');
  const [assignee, setAssignee] = useState('');
  const [taskType, setTaskType] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ status: filter });
    if (assignee) q.set('assignedTo', assignee);
    if (taskType) q.set('taskType', taskType);
    if (search.trim()) q.set('search', search.trim());
    try {
      setData(await api<ListResponse>(`/admin/tasks?${q}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [filter, assignee, taskType, search]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  // Deep link from a notification: /tasks?open=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('open');
    if (!id) return;
    const t = setTimeout(() => setOpenId(id));
    return () => clearTimeout(t);
  }, []);

  return (
    <>
      <PageHeader
        title={isSalesman ? 'My Tasks' : 'Salesman Tasks'}
        subtitle={isSalesman ? 'Work assigned to you by HQ — open a task to post your update' : 'Assign field work to salesmen and follow their updates'}
        actions={canAssign && <Button variant="primary" onClick={() => setAssigning(true)}>+ Assign task</Button>}
      />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}

      {!isSalesman && data && data.salesmen.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.salesmen.map((s) => (
            <button key={s.id} onClick={() => setAssignee(assignee === s.id ? '' : s.id)}
              className={`rounded-xl border bg-white p-3 text-left shadow-card transition-colors ${assignee === s.id ? 'border-amber-brand ring-2 ring-amber-brand/30' : 'border-slate-200/80 hover:border-slate-300'}`}>
              <div className="font-semibold text-navy">{s.name}</div>
              <div className="mt-1 flex flex-wrap gap-1 text-[11px]">
                <Badge tone="warn">{`${s.pending} pending`}</Badge><Badge tone="info">{`${s.inProgress} in progress`}</Badge>
                {s.overdue > 0 && <Badge tone="bad">{`${s.overdue} overdue`}</Badge>}<Badge tone="ok">{`${s.completed30d} done · 30 d`}</Badge>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Last update {s.lastUpdateAt ? formatDateTime(s.lastUpdateAt) : '—'}</div>
            </button>
          ))}
        </div>
      )}

      <Card>
        <div className="px-3 pt-2">
          <Tabs value={filter} onChange={setFilter} tabs={[
            { value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue' }, { value: 'completed', label: 'Completed' },
            { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' },
          ]} />
        </div>
        <div className="flex flex-wrap gap-2 p-3">
          <Input placeholder="Search task, dealer or area…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search tasks" />
          {!isSalesman && (
            <Select value={assignee} onChange={(e) => setAssignee(e.target.value)} className="max-w-56" aria-label="Salesman">
              <option value="">All salesmen</option>
              {data?.salesmen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}
          <Select value={taskType} onChange={(e) => setTaskType(e.target.value)} className="max-w-60" aria-label="Task type">
            <option value="">All task types</option>
            {Object.entries(TASK_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </div>
        {!data ? <Spinner /> : data.tasks.length === 0 ? <Empty>No tasks here.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  <th className={th}>Task</th><th className={th}>Dealer / area</th>{!isSalesman && <th className={th}>Salesman</th>}
                  <th className={th}>Due</th><th className={th}>Status</th><th className={th}>Latest update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.tasks.map((t) => (
                  <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(t.id)}>
                    <td className={`${td} min-w-56`}>
                      <div className="font-medium text-navy">{t.title}</div>
                      <div className="text-xs text-slate-500">{TASK_TYPE_LABEL[t.taskType]}{t.source === 'reminder' && ' · auto from payment reminder'}</div>
                    </td>
                    <td className={`${td} text-sm`}>{t.dealerName ? <><div>{t.dealerName}</div><div className="font-mono text-xs text-slate-500">{t.dealerCode} · {t.dealerCity}</div></> : t.area ?? '—'}</td>
                    {!isSalesman && <td className={`${td} whitespace-nowrap text-sm`}>{t.assigneeName}</td>}
                    <td className={`${td} whitespace-nowrap text-xs`}>{t.dueDate ? formatDate(t.dueDate) : '—'}{t.overdue && <div><Badge tone="bad">overdue</Badge></div>}</td>
                    <td className={td}><Badge tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Badge></td>
                    <td className={`${td} max-w-72 text-xs`}>
                      {t.lastUpdate ? <><div className="line-clamp-2">{t.lastUpdate.note}</div><div className="text-slate-500">{t.lastUpdate.authorName} · {formatDateTime(t.lastUpdate.createdAt)}</div></> : <span className="text-slate-400">No update yet</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {openId && <TaskDetail key={openId} id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
      {assigning && data && <AssignTask salesmen={data.salesmen} onClose={() => setAssigning(false)} onSaved={() => { setAssigning(false); load(); }} />}
    </>
  );
}

function TaskDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const staff = useStaff();
  const [t, setT] = useState<SalesTask | null>(null);
  const [status, setStatus] = useState<'pending' | 'in_progress' | 'completed'>('in_progress');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ task: SalesTask }>(`/admin/tasks/${id}`).then((r) => {
      setT(r.task);
      setStatus(r.task.status === 'pending' ? 'in_progress' : r.task.status === 'completed' ? 'completed' : 'in_progress');
    }).catch((e) => setError(e.message));
  }, [id]);

  const isAssignee = Boolean(staff && t && staff.id === t.assignedTo);
  const hqEditor = !staff?.is_salesman && can('tasks', 'edit');
  const canUpdate = t && t.status !== 'cancelled' && (isAssignee || hqEditor);

  async function post(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ task: SalesTask }>(`/admin/tasks/${id}/updates`, { method: 'POST', body: { status, note } });
      setT(r.task);
      setNote('');
      toast('Update saved');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    try {
      const r = await api<{ task: SalesTask }>(`/admin/tasks/${id}`, { method: 'PATCH', body: { status: 'cancelled' } });
      setT(r.task);
      toast('Task cancelled');
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={t ? t.title : 'Task'} onClose={onClose}>
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}
      {!t ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Type</dt><dd>{TASK_TYPE_LABEL[t.taskType]}</dd>
              <dt className="text-slate-500">Salesman</dt><dd>{t.assigneeName}</dd>
              {t.dealerName && <><dt className="text-slate-500">Dealer</dt><dd>{t.dealerName} <span className="font-mono text-xs text-slate-500">{t.dealerCode} · {t.dealerCity}</span></dd></>}
              {t.area && <><dt className="text-slate-500">Area</dt><dd>{t.area}</dd></>}
              <dt className="text-slate-500">Due</dt><dd>{t.dueDate ? formatDate(t.dueDate) : '—'} {t.overdue && <Badge tone="bad">overdue</Badge>}</dd>
              <dt className="text-slate-500">Assigned</dt><dd className="text-xs">{formatDateTime(t.createdAt)} by {t.createdByName ?? 'System (payment reminder)'}</dd>
            </dl>
            <Badge tone={statusTone(t.status)}>{STATUS_LABEL[t.status]}</Badge>
          </div>
          {t.instructions && <div className="whitespace-pre-line rounded-lg bg-amber-50 p-3 text-sm text-amber-950 ring-1 ring-amber-200"><div className="mb-1 text-xs font-semibold uppercase tracking-wide">Instructions</div>{t.instructions}</div>}

          {canUpdate && (
            <form onSubmit={post} className="space-y-2 rounded-lg border border-slate-200 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{isAssignee ? 'Post your update' : 'Add an update'}</div>
              <div className="flex flex-wrap gap-2">
                {(['pending', 'in_progress', 'completed'] as const).map((s) => (
                  <label key={s} className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${status === s ? 'bg-navy text-mango ring-navy' : 'ring-slate-300'}`}>
                    <input type="radio" name="status" className="sr-only" checked={status === s} onChange={() => setStatus(s)} />{STATUS_LABEL[s]}
                  </label>
                ))}
              </div>
              <textarea required minLength={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} rows={3}
                placeholder="What happened? e.g. Met owner, ₹50,000 cheque promised by Friday" aria-label="Update"
                className="w-full rounded-md border border-slate-300 p-2.5 text-sm focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/25" />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Submit update'}</Button>
                {hqEditor && t.status !== 'completed' && <Button type="button" variant="ghost" className="ml-auto text-bad" disabled={busy} onClick={cancel}>Cancel task</Button>}
              </div>
            </form>
          )}

          <div>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Updates</h4>
            {!t.updates?.length ? <p className="text-sm text-slate-500">No updates yet.</p> : (
              <ol className="space-y-2 border-l-2 border-slate-200 pl-3">
                {t.updates.map((u) => (
                  <li key={u.id} className="text-sm">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <Badge tone={statusTone(u.status)}>{STATUS_LABEL[u.status] ?? u.status}</Badge>{u.authorName ?? 'System'} · {formatDateTime(u.createdAt)}
                    </div>
                    <div className="mt-0.5 whitespace-pre-line">{u.note}</div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function AssignTask({ salesmen, onClose, onSaved }: { salesmen: SalesmanRow[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ taskType: 'payment_collection' as TaskType, title: '', assignedTo: salesmen[0]?.id ?? '', dealerId: '', area: '', dueDate: '', instructions: '' });
  const [dealers, setDealers] = useState<{ id: string; name: string; code: string; city: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!f.assignedTo) return;
    api<{ dealers: { id: string; name: string; code: string; city: string }[] }>(`/admin/dealers?salesmanId=${f.assignedTo}`)
      .then((r) => setDealers(r.dealers)).catch((e) => setError(e.message));
  }, [f.assignedTo]);

  const dealer = dealers?.find((d) => d.id === f.dealerId);
  const suggested = `${TASK_TYPE_LABEL[f.taskType]}${dealer ? ` · ${dealer.name}` : f.area ? ` · ${f.area}` : ''}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/admin/tasks', { method: 'POST', body: {
        taskType: f.taskType, title: f.title.trim() || suggested, assignedTo: f.assignedTo, dealerId: f.dealerId || null,
        area: f.area.trim() || null, dueDate: f.dueDate || null, instructions: f.instructions.trim() || null,
      } });
      toast('Task assigned · the salesman is notified');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title="Assign task to salesman" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="task-form" disabled={busy || !f.assignedTo}>{busy ? 'Saving…' : 'Assign task'}</Button>
      </>
    }>
      <form id="task-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        {!salesmen.length && <div className="sm:col-span-2"><Alert tone="warn">No active salesmen. Add one under RBAC &amp; Staff (department “Salesman”).</Alert></div>}
        <Field label="Salesman">
          <Select value={f.assignedTo} onChange={(e) => setF({ ...f, assignedTo: e.target.value, dealerId: '' })}>
            {salesmen.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Task type">
          <Select value={f.taskType} onChange={(e) => setF({ ...f, taskType: e.target.value as TaskType })}>
            {Object.entries(TASK_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label="Dealer (optional)" hint="Only dealers assigned to this salesman">
          <Select value={f.dealerId} onChange={(e) => setF({ ...f, dealerId: e.target.value })} disabled={!dealers}>
            <option value="">{dealers ? '— No dealer (e.g. new dealer appointment) —' : 'Loading…'}</option>
            {dealers?.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.code} · {d.city}</option>)}
          </Select>
        </Field>
        <Field label="Area / market (optional)"><Input value={f.area} maxLength={120} onChange={(e) => setF({ ...f, area: e.target.value })} placeholder="e.g. Sanganer market" /></Field>
        <Field label="Title" hint={f.title ? undefined : `Leave blank for “${suggested}”`} className="sm:col-span-2"><Input value={f.title} maxLength={160} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={suggested} /></Field>
        <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <div />
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Instructions</span>
          <textarea rows={3} maxLength={2000} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })}
            placeholder="e.g. Collect ₹1.2 lakh against ORD-2611-104 and 105. Cheque in company name only."
            className="w-full rounded-md border border-slate-300 p-2.5 text-sm focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/25" />
        </label>
      </form>
    </Modal>
  );
}
