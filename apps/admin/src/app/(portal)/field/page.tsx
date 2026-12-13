'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useStaff } from '@/components/session';
import { Alert, Badge, buttonClass, Card, Empty, Kpi, PageHeader, Spinner, statusTone, td, th } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatINR, formatNum } from '@/lib/format';
import { TASK_TYPE_LABEL, type FactoryOrder, type SalesTask } from '@/lib/types';

interface DealerRow { id: string; name: string; code: string; city: string; district: string | null; status: string; creditLimit: number; creditAvailable: number; mappedPainters: number }
interface Due { dealerId: string; totalDue: number; overdueAmount: number; maxOverdueDays: number; nextDueDate: string | null; stage: string | null }

/** Salesman home: their assigned dealers with dues and open orders, their open tasks, and quick actions. */
export default function FieldDeskPage() {
  const staff = useStaff();
  const [dealers, setDealers] = useState<DealerRow[] | null>(null);
  const [dues, setDues] = useState<Map<string, Due>>(new Map());
  const [tasks, setTasks] = useState<SalesTask[] | null>(null);
  const [orders, setOrders] = useState<FactoryOrder[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const fail = (e: Error) => setError(e.message);
    api<{ dealers: DealerRow[] }>('/admin/dealers?status=all').then((r) => setDealers(r.dealers)).catch(fail);
    api<{ dealers: Due[] }>('/admin/payment-reminders?stage=all').then((r) => setDues(new Map(r.dealers.map((d) => [d.dealerId, d])))).catch(fail);
    api<{ tasks: SalesTask[] }>('/admin/tasks?status=open').then((r) => setTasks(r.tasks)).catch(fail);
    api<{ orders: FactoryOrder[] }>('/admin/orders?status=open&pageSize=50').then((r) => setOrders(r.orders)).catch(fail);
  }, []);

  const outstanding = [...dues.values()].reduce((a, d) => a + d.totalDue, 0);
  const overdue = [...dues.values()].reduce((a, d) => a + d.overdueAmount, 0);
  const openByDealer = new Map<string, number>();
  for (const o of orders ?? []) openByDealer.set(o.dealerId, (openByDealer.get(o.dealerId) ?? 0) + 1);

  return (
    <>
      <PageHeader title={`Namaste${staff ? `, ${staff.name.split(' ')[0]}` : ''}`} subtitle="Your dealers, dues, orders and tasks in one place"
        actions={<>
          <Link href="/orders?place=1" className={buttonClass('primary')}>+ Place order for a dealer</Link>
          <Link href="/payment-reminders" className={buttonClass()}>Payment reminders</Link>
        </>} />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="My dealers" value={dealers ? formatNum(dealers.length) : '…'} icon="store" />
        <Kpi label="Outstanding" value={formatINR(outstanding, true)} icon="rupee" tone="mango" />
        <Kpi label="Overdue" value={formatINR(overdue, true)} sub="past credit days" icon="alert" tone="bad" />
        <Kpi label="Open orders" value={orders ? formatNum(orders.length) : '…'} sub="pending · processing · dispatched" icon="truck" tone="black" />
        <Kpi label="Open tasks" value={tasks ? formatNum(tasks.length) : '…'} sub={tasks?.some((t) => t.overdue) ? `${tasks.filter((t) => t.overdue).length} overdue` : undefined} icon="list" tone="ok" />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="My dealers">
          {!dealers ? <Spinner /> : dealers.length === 0 ? <Empty>No dealers are assigned to you yet. HQ assigns them by district.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr><th className={th}>Dealer</th><th className={`${th} text-right`}>Outstanding</th><th className={`${th} text-right`}>Overdue</th><th className={th}>Orders</th><th className={`${th} text-right`}>Painters</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dealers.map((d) => {
                    const due = dues.get(d.id);
                    const open = openByDealer.get(d.id) ?? 0;
                    return (
                      <tr key={d.id}>
                        <td className={`${td} min-w-48`}>
                          <div className="font-medium text-navy">{d.name} {d.status !== 'active' && <Badge tone={statusTone(d.status)}>{d.status}</Badge>}</div>
                          <div className="font-mono text-xs text-slate-500">{d.code} · {d.district ?? d.city}</div>
                        </td>
                        <td className={`${td} whitespace-nowrap text-right font-mono`}>{due ? formatINR(due.totalDue, true) : '—'}</td>
                        <td className={`${td} whitespace-nowrap text-right`}>
                          {due && due.overdueAmount > 0 ? <><div className="font-mono font-semibold text-bad">{formatINR(due.overdueAmount, true)}</div><div className="text-[11px] text-slate-500">{due.maxOverdueDays} d late</div></>
                            : due?.nextDueDate ? <span className="text-xs text-slate-500">due {formatDate(due.nextDueDate)}</span> : '—'}
                        </td>
                        <td className={`${td} whitespace-nowrap text-xs`}>
                          <Link href={`/orders?search=${encodeURIComponent(d.code)}`} className="hover:underline">{open ? `${open} open` : 'View'}</Link>
                        </td>
                        <td className={`${td} text-right font-mono text-sm`}>{formatNum(d.mappedPainters)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="My open tasks" action={<Link href="/tasks" className="text-xs font-semibold text-orange-ink hover:underline">All tasks →</Link>}>
            {!tasks ? <Spinner /> : tasks.length === 0 ? <Empty>No open tasks.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {tasks.slice(0, 8).map((t) => (
                  <li key={t.id}>
                    <Link href={`/tasks?open=${t.id}`} className="block px-4 py-2.5 hover:bg-slate-50">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-navy">{t.title}</span>
                        <Badge tone={t.overdue ? 'bad' : statusTone(t.status)}>{t.overdue ? 'overdue' : t.status.replace('_', ' ')}</Badge>
                      </div>
                      <div className="text-xs text-slate-500">{TASK_TYPE_LABEL[t.taskType]}{t.dueDate ? ` · due ${formatDate(t.dueDate)}` : ''}</div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Open orders" action={<Link href="/orders" className="text-xs font-semibold text-orange-ink hover:underline">All orders →</Link>}>
            {!orders ? <Spinner /> : orders.length === 0 ? <Empty>No open orders.</Empty> : (
              <ul className="divide-y divide-slate-100">
                {orders.slice(0, 8).map((o) => (
                  <li key={o.id} className="flex items-start justify-between gap-2 px-4 py-2.5 text-sm">
                    <div>
                      <div className="font-mono text-xs font-semibold text-navy">{o.orderNumber}</div>
                      <div className="text-xs text-slate-500">{o.dealerName} · {formatDateTime(o.createdAt)}</div>
                    </div>
                    <div className="text-right">
                      <Badge tone={statusTone(o.status)}>{o.status === 'backorder' ? 'pending stock' : o.status}</Badge>
                      <div className="mt-0.5 font-mono text-xs">{formatINR(o.grandTotal, true)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
