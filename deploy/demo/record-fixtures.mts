/**
 * Records the UI demo dataset for the static Cloudflare demo (no API, no database online).
 *
 * Runs against the LOCAL API and LOCAL dev database only (seeded demo data, never real data). It signs in as
 * a demo HQ admin, the demo dealer and the demo painter, calls every endpoint the screens use (each list with
 * its tab variants, then the detail of each record), and writes:
 *   apps/admin/src/demo/fixtures.ts     — what the HQ portal shows
 *   apps/app/src/demo/fixtures.ts       — what the dealer / painter app shows
 * (one JSON string per file, parsed at start-up, so TypeScript does not have to type a megabyte of data)
 *
 * Usage (local API on :4000, dev DB on :5433):
 *   npx tsx deploy/demo/record-fixtures.mts
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = process.env.API_URL ?? 'http://127.0.0.1:4000/api/v1';
const DB = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/orion_paints_db';
export const DEMO_DEALER_PHONE = '9000000001';
export const DEMO_PAINTER_PHONE = '9000000112';
const DEMO_ADMIN_EMAIL = 'demo.recorder@orionpaints.local';

type Fixture = { status: number; type: string; json?: unknown; base64?: string; disposition?: string };
type Store = Record<string, Fixture>;

/** Same key the demo BFF builds: METHOD path?sorted-non-empty-query */
function key(method: string, url: string): string {
  const u = new URL(url, 'http://x');
  const q = [...u.searchParams.entries()].filter(([, v]) => v !== '').sort(([a], [b]) => a.localeCompare(b));
  return `${method} ${u.pathname}${q.length ? `?${new URLSearchParams(q)}` : ''}`;
}

async function call(store: Store, token: string, url: string, opts: { method?: string; body?: unknown; binary?: boolean } = {}) {
  const method = opts.method ?? 'GET';
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const type = res.headers.get('content-type') ?? 'application/json';
  const fx: Fixture = { status: res.status, type };
  if (type.includes('json')) fx.json = await res.json();
  else {
    fx.base64 = Buffer.from(await res.arrayBuffer()).toString('base64');
    const d = res.headers.get('content-disposition');
    if (d) fx.disposition = d;
  }
  if (res.status >= 400) {
    console.warn(`  ! ${res.status} ${method} ${url}`);
    return null;
  }
  store[key(method, url)] = fx;
  return fx.json as any;
}

const qs = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

async function otpLogin(phone: string): Promise<string> {
  const s = await (await fetch(`${API}/auth/otp/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone }) })).json();
  if (!s.devOtp) throw new Error(`No dev OTP for ${phone}: is the local API running in development mode?`);
  const v = await (await fetch(`${API}/auth/otp/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, otp: s.devOtp, deviceId: 'demo-recorder' }) })).json();
  if (!v.accessToken) throw new Error(`OTP sign-in failed for ${phone}: ${JSON.stringify(v)}`);
  return v.accessToken;
}

/** A throwaway local Super Admin, disabled again at the end. Its password is random and never stored. */
async function adminLogin(db: pg.Client): Promise<{ token: string; id: string }> {
  const password = randomBytes(18).toString('base64url');
  const all = Object.fromEntries(['dealers', 'painters', 'products', 'qrBatches', 'creditNotes', 'orders', 'lifeStore', 'kawach', 'fraud', 'analytics', 'audit', 'staff', 'schemes']
    .map((m) => [m, { view: true, edit: true, approve: true, export: true }]));
  const { rows } = await db.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, approval_limit, permissions, mfa_enabled, status, must_change_password)
     VALUES ('Demo HQ Admin', $1, $2, 'Operations', 'Super Admin', 10000000, $3, FALSE, 'active', FALSE)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'active', must_change_password = FALSE, permissions = EXCLUDED.permissions
     RETURNING id`,
    [DEMO_ADMIN_EMAIL, await bcrypt.hash(password, 10), JSON.stringify(all)],
  );
  const r = await (await fetch(`${API}/auth/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password }) })).json();
  if (!r.accessToken) throw new Error(`Admin sign-in failed: ${JSON.stringify(r)}`);
  return { token: r.accessToken, id: rows[0].id };
}

/**
 * Makes sure the demo dealer has one part-fulfilled order with a pending-stock back-order, so those screens have
 * something to show. Changes only the LOCAL seeded demo data, once (skipped when a back-order exists).
 */
async function ensureBackorder(token: string, db: pg.Client) {
  const { rows } = await db.query(
    `SELECT o.id, (SELECT COUNT(*) FROM factory_orders b WHERE b.dealer_id = o.dealer_id AND b.status = 'backorder') AS n
     FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id
     WHERE d.phone = $1 AND o.status IN ('submitted', 'processing') ORDER BY o.created_at LIMIT 1`, [DEMO_DEALER_PHONE]);
  if (!rows[0] || Number(rows[0].n) > 0) return;
  const r = await fetch(`${API}/admin/orders/${rows[0].id}`, { headers: { authorization: `Bearer ${token}` } }).then((x) => x.json());
  const items = (r.order?.items ?? []).map((i: any, n: number) => ({ itemId: i.id, fulfilQuantity: n === 0 ? Math.floor(i.quantity / 2) : i.quantity }));
  if (!items.length || items[0].fulfilQuantity === r.order.items[0].quantity) return;
  const res = await fetch(`${API}/admin/orders/${rows[0].id}/split`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ items, note: 'Short on stock this week — balance will ship as soon as the next batch is packed' }),
  });
  console.log(`Back-order for the demo dealer: ${res.status}`);
}

/**
 * Sample receipts (UPI / bank and cash, spread over the last two weeks) and two debit notes for the demo dealers,
 * so the Daily Collection and DN screens have something to show. LOCAL seeded data only; runs once (skipped
 * when the demo dealer already has a debit note).
 */
async function ensureCollections(token: string, db: pg.Client) {
  const has = await db.query(`SELECT 1 FROM dealer_ledger_entries e JOIN dealers d ON d.id = e.dealer_id WHERE d.phone = $1 AND e.entry_type = 'debit_note'`, [DEMO_DEALER_PHONE]);
  if (has.rows[0]) return;
  const post = (u: string, body: unknown) => fetch(`${API}${u}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const dealers = (await db.query(`SELECT id, phone FROM dealers WHERE status = 'active' ORDER BY code LIMIT 8`)).rows;
  const demo = (await db.query(`SELECT d.id, (SELECT id FROM factory_orders WHERE dealer_id = d.id AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1) AS bill
                                FROM dealers d WHERE d.phone = $1`, [DEMO_DEALER_PHONE])).rows[0];
  if (demo?.bill) await post(`/admin/dealers/${demo.id}/debit-notes`, { amount: 1450, particulars: '2 × 1 L Orion primer sent with this bill on call', orderId: demo.bill });
  if (demo) await post(`/admin/dealers/${demo.id}/debit-notes`, { amount: 600, particulars: 'Urgent re-delivery freight' });
  let n = 0;
  for (let day = 13; day >= 0; day--) {
    for (const [i, d] of dealers.entries()) {
      if ((day + i) % 3 === 1) continue; // not every dealer pays every day
      const cash = (day + i) % 2 === 0;
      const amount = 2500 + ((day * 7 + i * 13) % 9) * 1250;
      const r = await post(`/admin/dealers/${d.id}/payments`, cash ? { amount, mode: 'cash' } : { amount, mode: 'bank', reference: `UTR${String(410000 + day * 100 + i)}` });
      if (r.ok && day > 0) {
        await db.query(`UPDATE dealer_ledger_entries SET created_at = created_at - make_interval(days => $2) - make_interval(hours => $3)
                        WHERE id = (SELECT id FROM dealer_ledger_entries WHERE dealer_id = $1 AND entry_type = 'payment' ORDER BY created_at DESC LIMIT 1)`, [d.id, day, i]);
      }
      n++;
    }
  }
  console.log(`Demo receipts: ${n}`);
}

/**
 * Two demo salesmen with district territories (their dealers map automatically) and one scheme limited to a few
 * products, so the salesman and product-selection screens have something to show. LOCAL seeded data only; once.
 */
async function ensureSalesmenAndSchemeProducts(token: string, db: pg.Client) {
  const post = (u: string, body: unknown) => fetch(`${API}${u}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const exists = await db.query(`SELECT 1 FROM internal_users WHERE department = 'Salesman' AND email LIKE 'demo-salesman-%'`);
  if (!exists.rows[0]) {
    const regions = (await db.query(`SELECT region, array_agg(DISTINCT district ORDER BY district) AS districts FROM dealers
                                     WHERE district IS NOT NULL AND region IN ('North', 'South') GROUP BY region`)).rows;
    const names: Record<string, string> = { North: 'Rakesh Verma (Salesman North)', South: 'Arun Kumar (Salesman South)' };
    for (const r of regions) {
      const res = await post('/admin/staff', {
        name: names[r.region], email: `demo-salesman-${r.region.toLowerCase()}@orionpaints.local`, department: 'Salesman', roleName: 'Salesman',
        region: r.region, approvalLimit: 0, districts: r.districts.slice(0, 7),
        permissions: { dealers: { view: true }, orders: { view: true }, painters: { view: true }, creditNotes: { view: true }, kawach: { view: true } },
      });
      console.log(`Demo salesman ${r.region}: ${res.status}`);
    }
  }
  await db.query(`INSERT INTO scheme_products (scheme_id, product_id)
                  SELECT s.id, p.id FROM schemes s JOIN products p ON p.sku IN ('LUX20', 'LUX10', 'EXT20')
                  WHERE s.title = 'Festive Smart TV Offer' ON CONFLICT DO NOTHING`);
}

async function recordAdmin(token: string): Promise<Store> {
  const s: Store = {};
  const get = (u: string, binary = false) => call(s, token, u, { binary });
  console.log('HQ portal…');
  for (const u of ['/admin/me', '/admin/overview', '/admin/products', '/admin/products?active=true', '/admin/qr-batches', '/admin/staff', '/admin/staff/meta',
    '/admin/system/backups', '/admin/painters/dealer-options', '/admin/kawach/settings', '/admin/credit-notes/months', '/admin/credit-notes/settings']) await get(u);
  for (const tf of ['monthly', 'yearly']) for (const st of ['all', 'active', 'hold', 'archived']) await get(`/admin/dealers?${qs({ timeframe: tf, region: 'all', status: st })}`);
  const base = { kyc: 'all', status: 'all', kawach: 'all', page: 1, pageSize: 100 };
  await get(`/admin/painters?${qs(base)}`);
  for (const kyc of ['pending', 'verified', 'rejected']) await get(`/admin/painters?${qs({ ...base, kyc })}`);
  for (const status of ['active', 'hold', 'archived']) await get(`/admin/painters?${qs({ ...base, status })}`);
  for (const kawach of ['active', 'in_progress', 'expired', 'none']) await get(`/admin/painters?${qs({ ...base, kawach })}`);
  await get('/admin/schemes/products');
  await get('/admin/staff/districts');
  for (const status of ['open', 'backorder', 'submitted', 'processing', 'dispatched', 'delivered', 'cancelled', 'all']) await get(`/admin/orders?${qs({ status, page: 1, pageSize: 50 })}`);
  for (const status of ['open', 'confirmed', 'processing', 'dispatched', 'delivered', 'cancelled', 'all']) await get(`/admin/reward-orders?${qs({ status, page: 1, pageSize: 50 })}`);
  for (const view of ['all', 'live', 'out_of_stock', 'hidden', 'archived']) await get(`/admin/life-store/products?${qs({ view })}`);
  for (const status of ['pending_submission', 'submitted_to_insurer', 'active', 'expiring', 'expired', 'cancelled', 'all']) await get(`/admin/kawach?${qs({ status })}`);
  for (const status of ['investigating', 'resolved', 'dismissed', 'all']) await get(`/admin/fraud-alerts?${qs({ status })}`);
  for (const months of [3, 6, 12]) await get(`/admin/analytics?${qs({ months })}`);
  await get(`/admin/audit-logs?${qs({ page: 1, pageSize: 100 })}`);
  await get(`/admin/qr-codes?${qs({ page: 1, pageSize: 50 })}`);
  for (const status of ['active', 'redeemed', 'blocked']) await get(`/admin/qr-codes?${qs({ page: 1, pageSize: 50, status })}`);

  const months = (s[key('GET', '/admin/credit-notes/months')]?.json as any)?.months ?? [];
  for (const m of months) {
    for (const status of ['all', 'draft', 'under_verification', 'approved', 'exported_to_tally', 'cn_issued']) await get(`/admin/credit-notes?${qs({ month: m.month, status })}`);
  }
  await get(`/admin/credit-notes?${qs({ month: 'all', status: 'all' })}`);
  for (const view of ['all', 'draft', 'active', 'upcoming', 'ended']) await get(`/admin/schemes?${qs({ view })}`);
  const col = await get('/admin/collections');
  for (const t of col?.trend ?? []) await get(`/admin/collections?${qs({ date: t.date })}`);

  // Details of every record shown in the lists.
  const list = (u: string, field: string) => ((s[key('GET', u)]?.json as any)?.[field] ?? []) as any[];
  for (const d of list(`/admin/dealers?${qs({ timeframe: 'monthly', region: 'all', status: 'all' })}`, 'dealers')) {
    await get(`/admin/dealers/${d.id}`); await get(`/admin/dealers/${d.id}/consumption`); await get(`/admin/dealers/${d.id}/ledger`);
  }
  for (const p of list(`/admin/painters?${qs(base)}`, 'painters')) await get(`/admin/painters/${p.id}`);
  for (const o of list(`/admin/orders?${qs({ status: 'all', page: 1, pageSize: 50 })}`, 'orders')) await get(`/admin/orders/${o.id}`);
  for (const o of list(`/admin/reward-orders?${qs({ status: 'all', page: 1, pageSize: 50 })}`, 'orders')) await get(`/admin/reward-orders/${o.id}`);
  for (const k of list(`/admin/kawach?${qs({ status: 'all' })}`, 'policies')) {
    await get(`/admin/kawach/${k.id}`);
    if (k.hasDocument) await get(`/admin/kawach/${k.id}/document`, true);
  }
  for (const sc of list(`/admin/schemes?${qs({ view: 'all' })}`, 'schemes')) await get(`/admin/schemes/${sc.id}`);
  for (const f of list(`/admin/fraud-alerts?${qs({ status: 'all' })}`, 'alerts')) await get(`/admin/fraud-alerts/${f.id}`);
  for (const b of list('/admin/qr-batches', 'batches')) {
    await get(`/admin/qr-batches/${b.id}`);
    await get(`/admin/qr-codes?${qs({ batchId: b.id, page: 1, pageSize: 50 })}`);
    await get(`/admin/qr-codes?${qs({ batchId: b.id, page: 1, pageSize: 96 })}`);
  }
  const cns = list(`/admin/credit-notes?${qs({ month: 'all', status: 'all' })}`, 'creditNotes');
  for (const c of cns) { await get(`/admin/credit-notes/${c.id}`); await get(`/admin/credit-notes/${c.id}/scans`); }
  if (months[1]) await get(`/admin/credit-notes/export-sheet?${qs({ month: months[1].month })}`, true);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await get(`/admin/credit-notes/export-sheet?${qs({ from: weekAgo, to: today })}`, true);
  await get('/admin/kawach/insurer-packet', true);
  return s;
}

async function recordApp(dealerToken: string, painterToken: string): Promise<Store> {
  const s: Store = {};
  console.log('Dealer mode…');
  const d = (u: string) => call(s, dealerToken, u);
  for (const u of ['/dealer/me', '/dealer/dashboard', '/dealer/painters', '/dealer/leaderboard', '/dealer/catalog', '/dealer/orders', '/dealer/statement', '/dealer/schemes']) await d(u);
  for (const g of ['pending', 'decided'] as const) for (const sc of ((s[key('GET', '/dealer/schemes')]?.json as any)?.[g] ?? [])) await d(`/dealer/schemes/${sc.id}`);
  for (const p of ((s[key('GET', '/dealer/painters')]?.json as any)?.painters ?? [])) await d(`/dealer/painters/${p.id}`);
  const now = new Date();
  for (let i = 0; i < 12; i++) {
    const m = new Date(now.getFullYear(), now.getMonth() - i, 1).toLocaleDateString('en-CA').slice(0, 7);
    await d(`/dealer/coupon-ledger?${qs({ month: m })}`);
  }
  console.log('Painter mode…');
  const p = (u: string, binary = false) => call(s, painterToken, u, { binary });
  for (const u of ['/painter/me', '/painter/kawach', '/painter/schemes', '/painter/life-store/orders', `/painter/timeline?${qs({ page: 1, pageSize: 30 })}`]) await p(u);
  for (const type of ['all', 'earned', 'store', 'kawach']) await p(`/painter/wallet?${qs({ type, page: 1, pageSize: 30 })}`);
  for (const sc of ((s[key('GET', '/painter/schemes')]?.json as any)?.schemes ?? [])) await p(`/painter/schemes/${sc.id}`);
  const k = (s[key('GET', '/painter/kawach')]?.json as any)?.policy;
  if (k?.hasDocument) await p(`/painter/kawach/${k.id}/document`, true);
  const store = await p('/life-store/products');
  for (const c of store?.categories ?? []) await p(`/life-store/products?${qs({ category: c })}`);
  return s;
}

const db = new pg.Client({ connectionString: DB });
await db.connect();
const admin = await adminLogin(db);
try {
  await ensureBackorder(admin.token, db);
  await ensureCollections(admin.token, db);
  await ensureSalesmenAndSchemeProducts(admin.token, db);
  const adminStore = await recordAdmin(admin.token);
  const appStore = await recordApp(await otpLogin(DEMO_DEALER_PHONE), await otpLogin(DEMO_PAINTER_PHONE));
  for (const [app, store] of [['admin', adminStore], ['app', appStore]] as const) {
    const out = path.join(ROOT, 'apps', app, 'src', 'demo', 'fixtures.ts');
    mkdirSync(path.dirname(out), { recursive: true });
    const json = JSON.stringify({ recordedAt: new Date().toISOString(), dealerPhone: DEMO_DEALER_PHONE, painterPhone: DEMO_PAINTER_PHONE, responses: store }).replaceAll(DEMO_ADMIN_EMAIL, 'demo@orionpaints.in');
    writeFileSync(out, `// Generated by deploy/demo/record-fixtures.mts from the local seeded demo data. Do not edit by hand.\nconst raw: string = ${JSON.stringify(json)};\nexport default raw;\n`);
    console.log(`${app}: ${Object.keys(store).length} responses → ${path.relative(ROOT, out)}`);
  }
} finally {
  await db.query(`UPDATE internal_users SET status = 'disabled' WHERE id = $1`, [admin.id]);
  await db.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE subject_id = $1 AND revoked_at IS NULL`, [admin.id]);
  await db.end();
}
