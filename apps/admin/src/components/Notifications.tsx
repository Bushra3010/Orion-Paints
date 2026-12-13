'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { StaffNotification } from '@/lib/types';

/** Bell with the signed-in staff member's notifications (task assignments, task updates, payment follow-ups). */
export function NotificationBell({ light }: { light?: boolean }) {
  const [data, setData] = useState<{ notifications: StaffNotification[]; unread: number } | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api<{ notifications: StaffNotification[]; unread: number }>('/admin/notifications').then(setData).catch(() => undefined);
  }, []);
  useEffect(() => {
    const first = setTimeout(load);
    const t = setInterval(load, 60_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && data?.unread) {
      await api('/admin/notifications/read', { method: 'POST', body: {} }).catch(() => undefined);
      setData((d) => d && { ...d, unread: 0 });
    }
  }

  return (
    <div ref={ref} className="relative">
      <button onClick={toggle} aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ''}`} aria-expanded={open}
        className={`relative inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${light ? 'text-slate-300 hover:bg-white/10 hover:text-white' : 'text-ink hover:bg-slate-100'}`}>
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        Alerts
        {Boolean(data?.unread) && <span className="rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">{data!.unread}</span>}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-80 overflow-hidden rounded-xl bg-white text-ink shadow-2xl ring-1 ring-black/10 lg:bottom-auto lg:left-0 lg:top-auto">
          <div className="border-b border-slate-100 px-3 py-2 text-xs font-bold uppercase tracking-wide text-slate-500">Notifications</div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {!data?.notifications.length ? <li className="px-3 py-6 text-center text-sm text-slate-500">Nothing yet.</li> : data.notifications.map((n) => (
              <li key={n.id} className={n.readAt ? '' : 'bg-amber-50/60'}>
                <Link href={n.link ?? '#'} onClick={() => setOpen(false)} className="block px-3 py-2.5 hover:bg-slate-50">
                  <div className="text-sm font-semibold text-navy">{n.title}</div>
                  <div className="line-clamp-2 text-xs text-slate-600">{n.body}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{formatDateTime(n.createdAt)}</div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
