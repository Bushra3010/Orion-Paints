'use client';

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';

type Variant = 'primary' | 'dark' | 'outline' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  // Orange → mango with black text: 6.9:1+ contrast across the whole gradient.
  primary: 'bg-brand text-navy font-extrabold shadow-[0_8px_20px_-8px_rgb(255_106_0/0.65)] hover:brightness-105',
  dark: 'bg-navy text-white font-bold shadow-[0_8px_20px_-10px_rgb(11_11_15/0.7)] active:bg-navy-2',
  outline: 'border-2 border-navy/15 bg-white text-ink font-bold hover:border-navy/30 active:bg-slate-50',
  ghost: 'text-ink font-semibold active:bg-black/5',
  danger: 'bg-rose-600 text-white font-bold',
};

/** 48px+ touch targets for field use (PRD §5). */
export function Button({ variant = 'primary', block, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; block?: boolean }) {
  return (
    <button
      {...p}
      className={`inline-flex min-h-12 items-center justify-center gap-2 press rounded-2xl px-5 text-base disabled:opacity-50 disabled:shadow-none disabled:pointer-events-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${variants[variant]} ${block ? 'w-full' : ''} ${className}`}
    />
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-black/5 bg-white shadow-card ${className}`}>{children}</section>;
}

const tones = {
  ok: 'bg-emerald-50 text-emerald-800 ring-emerald-600/25',
  bad: 'bg-rose-50 text-rose-800 ring-rose-600/25',
  warn: 'bg-amber-50 text-amber-900 ring-amber-500/35',
  info: 'bg-sky-50 text-sky-800 ring-sky-600/25',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-500/20',
};
export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-bold text-navy">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Input({ className = '', ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={`min-h-12 w-full rounded-2xl border-2 border-slate-200 bg-white px-3.5 text-base text-ink transition-colors placeholder:text-slate-400 focus:border-amber-brand focus:outline-none focus:ring-4 focus:ring-amber-brand/15 ${className}`}
    />
  );
}

export function Spinner() {
  const t = useT();
  return <div className="flex flex-col items-center gap-3 py-16 text-center text-sm font-semibold text-slate-500" role="status">
      <span aria-hidden className="h-8 w-8 animate-spin rounded-full border-[3px] border-amber-brand/20 border-t-amber-brand" />
      {t('common.loading')}
    </div>;
}

export function ErrorState({ error, onRetry }: { error: { code: string; message: string }; onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="mx-4 my-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center text-rose-800">
      <p>{error.code === 'offline' || error.code === 'api_unreachable' ? t('common.offline') : error.message}</p>
      {onRetry && <Button variant="outline" className="mt-3" onClick={onRetry}>{t('common.retry')}</Button>}
    </div>
  );
}

/** Bottom sheet built on <dialog>: focus trap, Esc to close and an inert background come for free. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useT();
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
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-lg rounded-t-3xl p-0 backdrop:bg-navy/70 backdrop:backdrop-blur-sm"
    >
      {open && (
        <div className="flex max-h-[92dvh] flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
            <h2 className="text-lg font-extrabold text-navy">{title}</h2>
            <button onClick={onClose} aria-label={t('common.close')} className="grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-lg text-navy transition-colors hover:bg-slate-200 focus-visible:outline-3 focus-visible:outline-amber-brand">✕</button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="safe-bottom border-t border-slate-100 bg-white px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

type ToastMsg = { id: number; text: string; tone: 'ok' | 'bad' };
let push: ((t: Omit<ToastMsg, 'id'>) => void) | null = null;
export const toast = (text: string, tone: 'ok' | 'bad' = 'ok') => push?.({ text, tone });

export function Toaster() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    let n = 0;
    push = (m) => {
      const id = ++n;
      setItems((xs) => [...xs, { ...m, id }]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 4500);
    };
    return () => { push = null; };
  }, []);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
      {items.map((m) => (
        <div key={m.id} className={`max-w-md rounded-2xl border-l-4 px-4 py-3 text-center text-sm font-semibold text-white shadow-xl ${m.tone === 'ok' ? 'border-mango bg-navy' : 'border-white/60 bg-rose-600'}`}>{m.text}</div>
      ))}
    </div>
  );
}
