import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { api, bearer, createAdmin, createBatch, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string };
const run = randomUUID().slice(0, 6);
// District names unique to this run (the test database is shared by every test file).
const ALPHA = `Alpha ${run}`;
const BETA = `Beta ${run}`;
const GAMMA = `Gamma ${run}`;

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body: unknown = {}) => api().post(url).set(bearer(token)).send(body as object),
  patch: (url: string, body: unknown = {}) => api().patch(url).set(bearer(token)).send(body as object),
});
const login = (email: string, password: string) => api().post('/api/v1/auth/admin/login').send({ email, password });
let n = 0;
const email = () => `sm-${run}-${++n}@test.local`;
const phone = () => `8${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

/** Creates a salesman through the Staff API (Salesman template) and signs them in with a permanent password. */
async function salesman(name: string, districts: string[]) {
  const meta = await as(admin.token).get('/api/v1/admin/staff/meta');
  const t = meta.body.templates.Salesman;
  const mail = email();
  const created = await as(admin.token).post('/api/v1/admin/staff', { name, email: mail, department: 'Salesman', region: 'All India', ...t, districts });
  expect({ s: created.status, b: created.body }).toMatchObject({ s: 201 });
  const first = await login(mail, created.body.temporaryPassword);
  const password = `Salesman-${run}-${n}`;
  await as(first.body.accessToken).post('/api/v1/admin/me/password', { currentPassword: created.body.temporaryPassword, newPassword: password });
  const again = await login(mail, password);
  return { id: created.body.staff.id as string, token: again.body.accessToken as string, staff: created.body.staff };
}

async function dealer(district: string, extra: Record<string, unknown> = {}) {
  const res = await as(admin.token).post('/api/v1/admin/dealers', {
    code: `SM-${run}-${++n}`, name: `Dealer ${district} ${n}`, contactPerson: 'Owner', phone: phone(), region: 'North', state: 'Rajasthan',
    city: 'Jaipur', district, creditLimit: 1_000_000, ...extra,
  });
  expect({ s: res.status, b: res.body }).toMatchObject({ s: 201 });
  return res.body.dealer as { id: string; code: string; phone: string; salesmanId: string | null; salesmanOverride: boolean; district: string };
}
const salesmanOf = async (dealerId: string) =>
  (await pool.query(`SELECT salesman_id, salesman_override FROM dealers WHERE id = $1`, [dealerId])).rows[0] as { salesman_id: string | null; salesman_override: boolean };

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(() => pool.end());

describe('district-wise salesman mapping', () => {
  let a: Awaited<ReturnType<typeof salesman>>;
  let b: Awaited<ReturnType<typeof salesman>>;

  it('maps every dealer in a salesman\'s districts to them, now and when dealers are added later', async () => {
    const early = await dealer(ALPHA);
    expect(early.salesmanId).toBeNull();
    expect(early.salesmanOverride).toBe(false);

    const preview = await as(admin.token).get('/api/v1/admin/staff/district-preview').query({ districts: `${ALPHA}, ${BETA}` });
    expect(preview.body.dealers.map((d: { id: string }) => d.id)).toContain(early.id);
    expect(preview.body.conflicts).toEqual([]);

    a = await salesman('Salesman A', [ALPHA, BETA]);
    expect(a.staff.districts.sort()).toEqual([ALPHA, BETA].sort());
    expect((await salesmanOf(early.id)).salesman_id).toBe(a.id);

    // New dealer in a covered district (district matched ignoring case and spacing).
    const later = await dealer(`  ${BETA.toUpperCase()} `);
    expect(later.salesmanId).toBe(a.id);
    const free = await dealer(GAMMA);
    expect(free.salesmanId).toBeNull();

    b = await salesman('Salesman B', [GAMMA]);
    expect((await salesmanOf(free.id)).salesman_id).toBe(b.id);

    const list = await as(admin.token).get('/api/v1/admin/staff');
    const row = list.body.staff.find((s: { id: string }) => s.id === a.id);
    expect(row).toMatchObject({ dealerCount: 2, department: 'Salesman' });

    // Editing a dealer's district re-maps it.
    const moved = await as(admin.token).patch(`/api/v1/admin/dealers/${later.id}`, { district: GAMMA });
    expect(moved.body.dealer).toMatchObject({ salesmanId: b.id, salesmanName: 'Salesman B', salesmanOverride: false });
    await as(admin.token).patch(`/api/v1/admin/dealers/${later.id}`, { district: BETA });
    expect((await salesmanOf(later.id)).salesman_id).toBe(a.id);
  });

  it('a district belongs to at most one salesman', async () => {
    const meta = await as(admin.token).get('/api/v1/admin/staff/meta');
    const clash = await as(admin.token).post('/api/v1/admin/staff', {
      name: 'Salesman C', email: email(), department: 'Salesman', region: 'All India', ...meta.body.templates.Salesman, districts: [ALPHA.toLowerCase()],
    });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('district_taken');
    expect(clash.body.error.message).toContain('Salesman A');
    // Nothing was created.
    expect((await pool.query(`SELECT 1 FROM internal_users WHERE name = 'Salesman C' AND email LIKE $1`, [`sm-${run}-%`])).rows).toHaveLength(0);

    const steal = await as(admin.token).patch(`/api/v1/admin/staff/${b.id}`, { districts: [GAMMA, BETA] });
    expect(steal.status).toBe(409);
    expect(steal.body.error.details.conflicts[0]).toMatchObject({ salesmanName: 'Salesman A' });
    // B keeps their old districts.
    expect((await pool.query(`SELECT district FROM salesman_districts WHERE user_id = $1`, [b.id])).rows.map((r) => r.district)).toEqual([GAMMA]);

    const preview = await as(admin.token).get('/api/v1/admin/staff/district-preview').query({ districts: BETA, userId: b.id });
    expect(preview.body.conflicts[0]).toMatchObject({ salesmanId: a.id });

    // Districts only for salesmen.
    const notSales = await as(admin.token).post('/api/v1/admin/staff', {
      name: 'Accounts', email: email(), department: 'Finance', region: 'All India', roleName: 'Accounts', approvalLimit: 0, permissions: {}, districts: ['Somewhere'],
    });
    expect(notSales.status).toBe(400);
  });

  it('a hand-picked salesman overrides the district until set back to auto', async () => {
    const d = await dealer(ALPHA, { salesmanId: b.id });
    expect(d).toMatchObject({ salesmanId: b.id, salesmanOverride: true });

    // Re-saving A's districts does not move the overridden dealer.
    expect((await as(admin.token).patch(`/api/v1/admin/staff/${a.id}`, { districts: [ALPHA, BETA] })).status).toBe(200);
    expect(await salesmanOf(d.id)).toEqual({ salesman_id: b.id, salesman_override: true });

    // Picking the district's own salesman is not an override.
    const same = await as(admin.token).patch(`/api/v1/admin/dealers/${d.id}`, { salesmanId: a.id });
    expect(same.body.dealer).toMatchObject({ salesmanId: a.id, salesmanOverride: false });
    await as(admin.token).patch(`/api/v1/admin/dealers/${d.id}`, { salesmanId: null });
    expect(await salesmanOf(d.id)).toEqual({ salesman_id: null, salesman_override: true });
    const auto = await as(admin.token).patch(`/api/v1/admin/dealers/${d.id}`, { salesmanId: 'auto' });
    expect(auto.body.dealer).toMatchObject({ salesmanId: a.id, salesmanOverride: false });

    // Only active salesmen can be picked.
    expect((await as(admin.token).patch(`/api/v1/admin/dealers/${d.id}`, { salesmanId: admin.id })).status).toBe(400);

    // Removing a district from the salesman unmaps its (non-overridden) dealers.
    await as(admin.token).patch(`/api/v1/admin/staff/${a.id}`, { districts: [BETA] });
    expect((await salesmanOf(d.id)).salesman_id).toBeNull();
    await as(admin.token).patch(`/api/v1/admin/staff/${a.id}`, { districts: [ALPHA, BETA] });
    expect((await salesmanOf(d.id)).salesman_id).toBe(a.id);
  });
});

describe('salesman data scoping', () => {
  const D1 = `Delta ${run}`;
  const D2 = `Epsilon ${run}`;
  let mine: Awaited<ReturnType<typeof dealer>>;
  let theirs: Awaited<ReturnType<typeof dealer>>;
  let s1: Awaited<ReturnType<typeof salesman>>;
  let s2: Awaited<ReturnType<typeof salesman>>;
  const ids = { myOrder: '', theirOrder: '', myPainter: '', theirPainter: '', myCn: '', theirCn: '' };

  beforeAll(async () => {
    mine = await dealer(D1);
    theirs = await dealer(D2);
    s1 = await salesman('Scope One', [D1]);
    s2 = await salesman('Scope Two', [D2]);
    const { codes } = await createBatch(admin.token, product.id, { region: 'All India' });
    let c = 0;
    for (const [d, key] of [[mine, 'my'], [theirs, 'their']] as const) {
      const session = await loginByOtp(d.phone);
      const painter = await createPainter(d.id);
      ids[`${key}Painter`] = painter.id;
      const o = await api().post('/api/v1/dealer/orders').set(bearer(session.accessToken))
        .send({ items: [{ productId: product.id, quantity: 2 }], deliveryAddress: 'Plot 12, MI Road, Jaipur 302001' });
      expect(o.status).toBe(201);
      ids[`${key}Order`] = o.body.order.id;
      const r = await api().post('/api/v1/dealer/qr/redeem').set(bearer(session.accessToken))
        .send({ tokenOrSerial: codes[c++].encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: `dev-${d.id}` });
      expect(r.status).toBe(200);
      ids[`${key}Cn`] = (await pool.query(`SELECT id FROM dealer_credit_notes WHERE dealer_id = $1`, [d.id])).rows[0].id;
    }
  });

  it('sees only their own dealers (list, detail, consumption, ledger)', async () => {
    const list = await as(s1.token).get('/api/v1/admin/dealers');
    expect(list.status).toBe(200);
    const listed = list.body.dealers.map((d: { id: string }) => d.id);
    expect(listed).toContain(mine.id);
    expect(listed).not.toContain(theirs.id);
    expect(list.body.dealers.every((d: { salesmanId: string }) => d.salesmanId === s1.id)).toBe(true);
    // A salesman cannot widen the list with filters.
    expect((await as(s1.token).get('/api/v1/admin/dealers').query({ salesmanId: s2.id })).body.dealers).toEqual([]);

    expect((await as(s1.token).get(`/api/v1/admin/dealers/${mine.id}`)).status).toBe(200);
    expect((await as(s1.token).get(`/api/v1/admin/dealers/${mine.id}/ledger`)).status).toBe(200);
    for (const path of ['', '/consumption', '/ledger']) {
      expect((await as(s1.token).get(`/api/v1/admin/dealers/${theirs.id}${path}`)).status).toBe(404);
    }
  });

  it('cannot act on another salesman\'s dealer even with edit/approve rights', async () => {
    // HQ widens s1's permissions; the dealer scope still applies.
    await as(admin.token).patch(`/api/v1/admin/staff/${s1.id}`, {
      permissions: { dealers: { view: true, edit: true, approve: true }, orders: { view: true, edit: true }, painters: { view: true, edit: true },
        creditNotes: { view: true, edit: true }, kawach: { view: true } },
    });
    expect((await as(s1.token).post(`/api/v1/admin/dealers/${theirs.id}/payments`, { amount: 100, mode: 'cash' })).status).toBe(404);
    expect((await as(s1.token).patch(`/api/v1/admin/dealers/${theirs.id}`, { name: 'Hijacked' })).status).toBe(404);
    expect((await as(s1.token).patch(`/api/v1/admin/orders/${ids.theirOrder}`, { status: 'processing' })).status).toBe(404);
    // Only HQ reassigns dealers.
    expect((await as(s1.token).patch(`/api/v1/admin/dealers/${mine.id}`, { salesmanId: s2.id })).status).toBe(403);
    // Enrolling a painter under someone else's dealer.
    const enrol = await as(s1.token).post('/api/v1/admin/painters', { name: 'New Painter', phone: phone(), mappedDealerId: theirs.id, city: 'Jaipur' });
    expect(enrol.status).toBe(404);
    const bulk = await as(s1.token).post('/api/v1/admin/credit-notes/bulk-actions', { action: 'submit', ids: [ids.theirCn] });
    expect(bulk.body).toMatchObject({ done: 0, failed: [{ id: ids.theirCn, reason: 'Credit note not found' }] });
    expect((await pool.query(`SELECT status FROM dealer_credit_notes WHERE id = $1`, [ids.theirCn])).rows[0].status).toBe('draft');
  });

  it('orders, painters and credit notes are limited to their dealers', async () => {
    const orders = await as(s1.token).get('/api/v1/admin/orders');
    const orderIds = orders.body.orders.map((o: { id: string }) => o.id);
    expect(orderIds).toContain(ids.myOrder);
    expect(orderIds).not.toContain(ids.theirOrder);
    expect(orders.body.statusCounts.reduce((a: number, r: { n: number }) => a + r.n, 0)).toBe(orders.body.total);
    expect((await as(s1.token).get(`/api/v1/admin/orders/${ids.myOrder}`)).status).toBe(200);
    expect((await as(s1.token).get(`/api/v1/admin/orders/${ids.theirOrder}`)).status).toBe(404);

    const painters = await as(s1.token).get('/api/v1/admin/painters');
    const painterIds = painters.body.painters.map((p: { id: string }) => p.id);
    expect(painterIds).toContain(ids.myPainter);
    expect(painterIds).not.toContain(ids.theirPainter);
    expect(painters.body.summary.total).toBe(painters.body.total);
    expect((await as(s1.token).get(`/api/v1/admin/painters/${ids.theirPainter}`)).status).toBe(404);
    const options = (await as(s1.token).get('/api/v1/admin/painters/dealer-options')).body.dealers.map((d: { id: string }) => d.id);
    expect(options).toEqual([mine.id]);

    const cns = await as(s1.token).get('/api/v1/admin/credit-notes');
    const cnIds = cns.body.creditNotes.map((c: { id: string }) => c.id);
    expect(cnIds).toContain(ids.myCn);
    expect(cnIds).not.toContain(ids.theirCn);
    expect((await as(s1.token).get(`/api/v1/admin/credit-notes/${ids.theirCn}`)).status).toBe(404);
    expect((await as(s1.token).get(`/api/v1/admin/credit-notes/${ids.theirCn}/scans`)).status).toBe(404);
    expect((await as(s1.token).get(`/api/v1/admin/credit-notes/${ids.myCn}/scans`)).status).toBe(200);

    const kawach = await as(s1.token).get('/api/v1/admin/kawach');
    expect(kawach.status).toBe(200);

    // Daily payment collection only lists their dealers' receipts.
    for (const d of [mine, theirs]) {
      expect((await as(admin.token).post(`/api/v1/admin/dealers/${d.id}/payments`, { amount: 500, mode: 'cash' })).status).toBe(201);
    }
    const coll = await as(s1.token).get('/api/v1/admin/collections');
    expect(coll.status).toBe(200);
    const collDealers = new Set(coll.body.entries.map((e: { dealerId: string }) => e.dealerId));
    expect(collDealers.has(mine.id)).toBe(true);
    expect(collDealers.has(theirs.id)).toBe(false);
    const all = await as(admin.token).get('/api/v1/admin/collections');
    expect(new Set(all.body.entries.map((e: { dealerId: string }) => e.dealerId)).has(theirs.id)).toBe(true);

    const overview = await as(s1.token).get('/api/v1/admin/overview');
    expect(overview.body.kpis.activeDealers).toBe(1);
    expect(overview.body.kpis.validScans).toBe(1);
    expect(overview.body.recentScans.every((s: { dealerName: string }) => s.dealerName.includes(D1))).toBe(true);
  });

  it('admins still see everything', async () => {
    const list = (await as(admin.token).get('/api/v1/admin/dealers')).body;
    const listed = list.dealers.map((d: { id: string }) => d.id);
    expect(listed).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    expect(list.salesmen.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining([s1.id, s2.id]));
    const bySalesman = (await as(admin.token).get('/api/v1/admin/dealers').query({ salesmanId: s2.id })).body.dealers.map((d: { id: string }) => d.id);
    expect(bySalesman).toEqual([theirs.id]);

    const orders = (await as(admin.token).get('/api/v1/admin/orders').query({ pageSize: 100 })).body.orders.map((o: { id: string }) => o.id);
    expect(orders).toEqual(expect.arrayContaining([ids.myOrder, ids.theirOrder]));
    expect((await as(admin.token).get(`/api/v1/admin/painters/${ids.theirPainter}`)).status).toBe(200);
    expect((await as(admin.token).get(`/api/v1/admin/credit-notes/${ids.theirCn}`)).status).toBe(200);
    expect((await as(admin.token).get(`/api/v1/admin/dealers/${theirs.id}/ledger`)).status).toBe(200);
  });
});
