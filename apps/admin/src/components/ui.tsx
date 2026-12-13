'use client';

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Icon, type IconName } from './icons';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const variants: Record<Variant, string> = {
  // Mango → orange on hover, always with black text (AA on both).
  primary: 'bg-mango text-navy font-bold shadow-sm hover:bg-amber-brand active:brightness-95',
  secondary: 'bg-white text-ink border border-slate-300 font-medium shadow-sm hover:border-navy/40 hover:bg-slate-50',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 font-semibold',
  ghost: 'text-ink hover:bg-slate-100',
};

/** Button styling, also used on <Link>/<a> so links never wrap a <button>. */
export function buttonClass(variant: Variant = 'secondary', size: 'sm' | 'md' = 'md', extra = '') {
  const sz = size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-sm';
  return `inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${sz} ${variants[variant]} ${extra}`;
}

export function Button({ variant = 'secondary', size = 'md', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return <button {...p} className={buttonClass(variant, size, className)} />;
}

const tones = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  bad: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  warn: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  info: 'bg-sky-50 text-sky-700 ring-sky-600/20',
};
export type Tone = keyof typeof tones;

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset capitalize ${tones[tone]}`}>{typeof children === 'string' ? children.replace(/_/g, ' ').replace(/^cn /, 'CN ') : children}</span>;
}

export const statusTone = (s: string): Tone =>
  ({ delivered: 'ok', approved: 'ok', cn_issued: 'ok', reconciled: 'ok', closed: 'neutral', exported_to_tally: 'info', under_verification: 'warn',
     draft: 'neutral', disputed: 'bad', submitted: 'warn', backorder: 'warn', processing: 'info', dispatched: 'info', cancelled: 'neutral',
     in_progress: 'info', completed: 'ok', upcoming: 'info', due: 'warn', overdue: 'bad',
     active: 'ok', valid: 'ok', verified: 'ok', redeemed: 'info', paused: 'warn', pending: 'warn', hold: 'warn', blocked: 'bad', rejected: 'bad', archived: 'neutral', inactive: 'neutral' } as Record<string, Tone>)[s] ?? 'neutral';

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-200/80 bg-white shadow-card ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <h2 className="flex items-center gap-2 font-bold text-navy"><span aria-hidden className="h-4 w-1 rounded-full bg-amber-brand" />{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-navy">{title}</h1>
        <div aria-hidden className="mt-1.5 h-1 w-10 rounded-full bg-brand" />
        {subtitle && <p className="mt-1.5 text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const fieldCls = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-ink placeholder:text-slate-400 focus:border-amber-brand focus:outline-none focus:ring-2 focus:ring-amber-brand/25 disabled:bg-slate-50 disabled:text-slate-500';

export function Field({ label, hint, error, children, className = '' }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-bad">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function Input({ className = '', ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={`${fieldCls} ${className}`} />;
}

export function Select({ className = '', children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={`${fieldCls} pr-7 ${className}`}>
      {children}
    </select>
  );
}

export function Modal({ open, title, onClose, children, footer, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={`m-auto w-[calc(100%-2rem)] ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-xl p-0 shadow-2xl backdrop:bg-navy/60 backdrop:backdrop-blur-[2px]`}
    >
      {open && (
        <>
          <header className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 shadow-[inset_0_3px_0_var(--color-amber-brand)]">
            <h2 className="text-base font-extrabold text-navy">{title}</h2>
            <button onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-ink">✕</button>
          </header>
          <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel, tone = 'danger', onConfirm, onClose, busy }: {
  open: boolean; title: string; message: ReactNode; confirmLabel: string; tone?: 'danger' | 'primary'; onConfirm: () => void; onClose: () => void; busy?: boolean;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={tone} onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</Button>
      </>
    }>
      <div className="text-slate-600">{message}</div>
    </Modal>
  );
}

export function Alert({ tone = 'bad', children }: { tone?: 'bad' | 'ok' | 'warn'; children: ReactNode }) {
  const c = { bad: 'border-rose-200 bg-rose-50 text-rose-800', ok: 'border-emerald-200 bg-emerald-50 text-emerald-800', warn: 'border-amber-200 bg-amber-50 text-amber-900' }[tone];
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 text-sm ${c}`}>{children}</div>;
}

/** Lightweight toast: call `toast('Saved')` from anywhere in the portal. */
type ToastMsg = { id: number; text: string; tone: 'ok' | 'bad' };
let push: ((t: Omit<ToastMsg, 'id'>) => void) | null = null;
export const toast = (text: string, tone: 'ok' | 'bad' = 'ok') => push?.({ text, tone });

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    let n = 0;
    push = (t) => {
      const id = ++n;
      setItems((xs) => [...xs, { ...t, id }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4000);
    };
    return () => { push = null; };
  }, []);
  return (
    <div className="no-print fixed bottom-4 right-4 z-50 flex flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`rounded-lg border-l-4 px-4 py-2.5 text-sm font-medium text-white shadow-lg ${t.tone === 'ok' ? 'border-mango bg-navy' : 'border-white/60 bg-rose-600'}`}>{t.text}</div>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-slate-500">{children}</div>;
}

export function Spinner() {
  return <div className="px-4 py-10 text-center text-slate-400">Loading…</div>;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-ink"
      title={value}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

export const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap';
export const td = 'px-3 py-2.5 align-middle';

/** Accent colours for KPI cards: a top bar plus a tinted icon tile. */
export const KPI_TONES = {
  orange: { bar: 'bg-amber-brand', tile: 'bg-amber-brand/15 text-orange-ink' },
  mango: { bar: 'bg-mango', tile: 'bg-mango/25 text-navy' },
  black: { bar: 'bg-navy', tile: 'bg-navy text-mango' },
  ok: { bar: 'bg-emerald-500', tile: 'bg-emerald-100 text-emerald-700' },
  bad: { bar: 'bg-rose-500', tile: 'bg-rose-100 text-rose-700' },
} as const;
export type KpiTone = keyof typeof KPI_TONES;

export function Kpi({ label, value, sub, accent, icon, tone }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean; icon?: IconName; tone?: KpiTone }) {
  const c = KPI_TONES[tone ?? (accent ? 'mango' : 'orange')];
  return (
    <div className={`relative overflow-hidden rounded-xl border p-4 shadow-card ${accent ? 'border-mango bg-mango/10' : 'border-slate-200/80 bg-white'}`}>
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${c.bar}`} />
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</div>
        {icon && <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${c.tile}`}><Icon name={icon} /></span>}
      </div>
      <div className="mt-1.5 font-mono text-xl font-extrabold text-navy">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`h-8 whitespace-nowrap rounded px-3 text-xs font-semibold transition-colors ${value === o.value ? 'bg-navy text-mango' : 'text-slate-600 hover:bg-slate-100'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={`-mb-px whitespace-nowrap border-b-[3px] px-3 py-2 text-sm font-semibold transition-colors ${value === t.value ? 'border-amber-brand text-navy' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-ink'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Download a file produced by a POST (e.g. Tally export) through the BFF. */
export async function downloadPost(path: string, body: unknown, fallbackName: string): Promise<void> {
  const res = await fetch(`/bff/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error?.message ?? 'Export failed');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
