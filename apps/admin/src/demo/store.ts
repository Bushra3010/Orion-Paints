/**
 * Static UI demo (no API, no database): answers BFF requests from responses recorded locally from seeded demo
 * data by deploy/demo/record-fixtures.mts. Turned on with NEXT_PUBLIC_DEMO_STATIC=true at build time (see deploy/cloudflare/demo.sh).
 */
import raw from './fixtures';

type Fixture = { status: number; type: string; json?: unknown; base64?: string; disposition?: string };
interface DemoData { recordedAt: string; dealerPhone: string; painterPhone: string; responses: Record<string, Fixture> }

// Inlined at build time (NEXT_PUBLIC_*), so it is fixed for the whole deployment.
export const DEMO_STATIC = process.env.NEXT_PUBLIC_DEMO_STATIC === 'true';

let parsed: DemoData | null = null;
export const demoData = (): DemoData => (parsed ??= JSON.parse(raw) as DemoData);

const IGNORED = new Set(['search', 'page', 'pageSize']);

function normalise(method: string, pathname: string, params: URLSearchParams) {
  const q = [...params.entries()].filter(([, v]) => v !== '').sort(([a], [b]) => a.localeCompare(b));
  return `${method} ${pathname}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
}

/** Exact recorded request, else the recorded variant of the same path whose filters agree most. */
function find(method: string, pathname: string, params: URLSearchParams): Fixture | null {
  const all = demoData().responses;
  const exact = all[normalise(method, pathname, params)];
  if (exact) return exact;
  let best: { score: number; fx: Fixture } | null = null;
  for (const [k, fx] of Object.entries(all)) {
    const [m, rest] = [k.slice(0, k.indexOf(' ')), k.slice(k.indexOf(' ') + 1)];
    const [p, q = ''] = rest.split('?');
    if (m !== method || p !== pathname) continue;
    const rec = new URLSearchParams(q);
    let score = 0;
    for (const [name, value] of params) {
      if (IGNORED.has(name) || !value) continue;
      if (rec.get(name) === value) score += 2;
      else if (rec.has(name)) score -= 1;
    }
    for (const name of rec.keys()) if (!params.has(name) && !IGNORED.has(name)) score -= 0.5;
    if (!best || score > best.score) best = { score, fx };
  }
  return best?.fx ?? null;
}

/** Narrow the main list in a response to items mentioning the search text (the API would have done this). */
function applySearch(json: unknown, search: string): unknown {
  if (!search || !json || typeof json !== 'object' || Array.isArray(json)) return json;
  const out: Record<string, unknown> = { ...(json as Record<string, unknown>) };
  const needle = search.toLowerCase();
  for (const [k, v] of Object.entries(out)) {
    if (Array.isArray(v) && v.length && typeof v[0] === 'object') {
      const kept = v.filter((item) => JSON.stringify(item).toLowerCase().includes(needle));
      out[k] = kept;
      if (typeof out.total === 'number') out.total = kept.length;
      break;
    }
  }
  return out;
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export const readOnly = () =>
  json({ error: { code: 'demo_read_only', message: 'Demo mode: this action is not saved. Everything shown is sample data.' } }, 409);

const APPROVED_OR_LATER = ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'];
const shiftDay = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Daily Party CNs filtered by a date range. The demo was recorded on one day but is viewed on later ones, so the
 * requested range is read relative to the recording day ("last 7 days" shows the recorded last 7 days).
 */
function creditNotesByRange(params: URLSearchParams): Response | null {
  const from = params.get('from');
  const to = params.get('to');
  const base = demoData().responses['GET /admin/credit-notes?month=all&status=all']?.json as
    { creditNotes: { date: string; status: string; totalScans: number; validScans: number; rejectedScans: number; totalCash: number; cnAmount: number; approvedAmount: number | null }[]; today: string } | undefined;
  if (!from || !to || !base) return null;
  const viewerToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const lag = Math.max(0, Math.round((Date.parse(viewerToday) - Date.parse(base.today)) / 86_400_000));
  const [f, t] = [shiftDay(from, -lag), shiftDay(to, -lag)];
  const status = params.get('status') ?? 'all';
  const list = base.creditNotes.filter((c) => c.date >= f && c.date <= t && (status === 'all' || c.status === status));
  const sum = (fn: (c: (typeof list)[number]) => number) => Math.round(list.reduce((a, c) => a + fn(c), 0) * 100) / 100;
  const body = {
    ...base,
    creditNotes: list,
    summary: {
      count: list.length, totalScans: sum((c) => c.totalScans), validScans: sum((c) => c.validScans), rejectedScans: sum((c) => c.rejectedScans),
      totalCash: sum((c) => Number(c.totalCash)), cnAmount: sum((c) => Number(c.cnAmount)),
      approvedAmount: sum((c) => (APPROVED_OR_LATER.includes(c.status) ? Number(c.approvedAmount ?? 0) : 0)),
      pendingAmount: sum((c) => (['draft', 'under_verification'].includes(c.status) ? Number(c.cnAmount) : 0)),
    },
    today: viewerToday,
  };
  return json(applySearch(body, params.get('search') ?? ''));
}

/** Serves a recorded GET (JSON or file). */
export function recorded(method: string, url: URL, apiPath: string): Response {
  if (apiPath === '/admin/credit-notes') {
    const ranged = creditNotesByRange(url.searchParams);
    if (ranged) return ranged;
  }
  const fx = find(method, apiPath, url.searchParams);
  if (!fx) return json({ error: { code: 'not_found', message: 'Not available in the demo' } }, 404);
  if (fx.base64 !== undefined) {
    const headers: Record<string, string> = { 'content-type': fx.type, 'cache-control': 'no-store' };
    if (fx.disposition) headers['content-disposition'] = fx.disposition;
    return new Response(Uint8Array.from(atob(fx.base64), (c) => c.charCodeAt(0)), { status: fx.status, headers });
  }
  return json(applySearch(fx.json, url.searchParams.get('search') ?? ''), fx.status);
}

/** The recorded body for a GET path, for building simulated responses. */
export function recordedJson<T = unknown>(apiPath: string): T | null {
  const fx = demoData().responses[`GET ${apiPath}`];
  return (fx?.json as T) ?? null;
}
