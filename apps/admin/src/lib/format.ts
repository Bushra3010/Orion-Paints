const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('en-IN');

export const formatINR = (v: number | string | null | undefined, whole = false) =>
  v === null || v === undefined || v === '' ? '—' : (whole ? inr0 : inr).format(Number(v));
export const formatNum = (v: number | string | null | undefined) => (v === null || v === undefined ? '—' : num.format(Number(v)));
export const formatDate = (v: string | null | undefined) =>
  v ? new Date(v.length === 10 ? `${v}T00:00:00` : v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const formatDateTime = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const formatVolume = (litres: number, kg: number) =>
  [litres ? `${num.format(Math.round(litres))} L` : '', kg ? `${num.format(Math.round(kg))} Kg` : ''].filter(Boolean).join(' · ') || '—';

/** Current month in India as YYYY-MM. */
export const istMonth = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
export const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
