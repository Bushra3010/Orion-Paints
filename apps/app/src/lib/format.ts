const L = 'en-IN';

export const num = (v: number | null | undefined) => (v == null ? '—' : new Intl.NumberFormat(L).format(v));

export const inr = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat(L, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

export const date = (v: string | null | undefined) =>
  v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString(L, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const dateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString(L, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
