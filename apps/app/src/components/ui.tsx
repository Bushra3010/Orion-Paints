'use client';

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { useLang, useT } from '@/lib/i18n';

type Variant = 'primary' | 'dark' | 'outline' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-mango text-navy font-bold active:bg-[#f0aa00]',
  dark: 'bg-navy text-white font-semibold active:bg-navy-2',
  outline: 'border-2 border-slate-300 bg-white text-ink font-semibold active:bg-slate-50',
  ghost: 'text-ink font-semibold active:bg-slate-100',
  danger: 'bg-bad text-white font-semibold',
};

/** 48px+ touch targets for field use (PRD §5). */
export function Button({ variant = 'primary', block, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; block?: boolean }) {
  return (
    <button
      {...p}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-base transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-brand ${variants[variant]} ${block ? 'w-full' : ''} ${className}`}
    />
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white ${className}`}>{children}</section>;
}

const tones = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  bad: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  warn: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  info: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-500/20',
};
export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Input({ className = '', ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={`min-h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 text-base text-ink placeholder:text-slate-400 focus:border-amber-brand focus:outline-none ${className}`}
    />
  );
}

export function Spinner() {
  const t = useT();
  return <div className="py-16 text-center text-slate-400">{t('common.loading')}</div>;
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
      className="mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-lg rounded-t-3xl p-0 backdrop:bg-navy/60"
    >
      {open && (
        <div className="flex max-h-[92dvh] flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
            <h2 className="text-lg font-bold text-navy">{title}</h2>
            <button onClick={onClose} aria-label={t('common.close')} className="grid h-11 w-11 place-items-center rounded-full text-xl text-slate-500 active:bg-slate-100">✕</button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="safe-bottom border-t border-slate-100 bg-white px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** EN / हिंदी switch shown in the top bar. Also saves the choice to the painter's profile. */
export function LangSwitch({ onChange, dark }: { onChange?: (l: 'en' | 'hi') => void; dark?: boolean }) {
  const { lang, setLang } = useLang();
  return (
    <div role="radiogroup" aria-label="Language / भाषा" className={`inline-flex rounded-full p-0.5 ${dark ? 'bg-white/10' : 'bg-slate-200'}`}>
      {(['en', 'hi'] as const).map((l) => (
        <button key={l} role="radio" aria-checked={lang === l} onClick={() => { setLang(l); onChange?.(l); }}
          className={`min-h-9 rounded-full px-3 text-sm font-bold ${lang === l ? 'bg-mango text-navy' : dark ? 'text-white/80' : 'text-slate-600'}`}>
          {l === 'en' ? 'EN' : 'हिंदी'}
        </button>
      ))}
    </div>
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
        <div key={m.id} className={`max-w-md rounded-xl px-4 py-3 text-center text-sm font-semibold text-white shadow-xl ${m.tone === 'ok' ? 'bg-navy' : 'bg-bad'}`}>{m.text}</div>
      ))}
    </div>
  );
}
