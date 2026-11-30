import type { Lang } from './i18n';

const locale = (l: Lang) => (l === 'hi' ? 'hi-IN' : 'en-IN');

/** Digits stay Latin in Hindi too (as on Indian currency and bills), so amounts read the same in both languages. */
export const num = (v: number | null | undefined, l: Lang = 'en') =>
  v == null ? '—' : new Intl.NumberFormat(`${locale(l)}-u-nu-latn`).format(v);

export const inr = (v: number | null | undefined, l: Lang = 'en') =>
  v == null ? '—' : new Intl.NumberFormat(`${locale(l)}-u-nu-latn`, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

export const date = (v: string | null | undefined, l: Lang = 'en') =>
  v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString(`${locale(l)}-u-nu-latn`, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const dateTime = (v: string | null | undefined, l: Lang = 'en') =>
  v ? new Date(v).toLocaleString(`${locale(l)}-u-nu-latn`, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
