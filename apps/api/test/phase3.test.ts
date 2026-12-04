import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { kawachSweep, todayIst } from '../src/services/kawach.js';
import { api, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');

beforeAll(async () => {
  admin = await createAdmin();
  // Tests below assume the default premium and cover; tests in this file change them and restore them.
  await pool.query(`UPDATE kawach_settings SET annual_points_cost = 500, coverage_amount = 500000 WHERE id = 1`);
});
afterAll(() => pool.end());

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body?: object) => api().post(url).set(bearer(token)).send(body),
  patch: (url: string, body?: object) => api().patch(url).set(bearer(token)).send(body),
  del: (url: string) => api().delete(url).set(bearer(token)),
});

async function painterWithPoints(points: number, over: { kyc?: string } = {}) {
  const dealer = await createDealer();
  const p = await createPainter(dealer.id, { kyc: over.kyc ?? 'verified' });
  if (points) {
    const r = await as(admin.token).post(`/api/v1/admin/painters/${p.id}/points`, { type: 'admin_bonus', points, reason: 'Test credit' });
    expect(r.status).toBe(200);
  }
  await pool.query(`UPDATE painters SET kyc_doc_type = 'Aadhaar', kyc_doc_number = '123412341234' WHERE id = $1`, [p.id]);
  const s = await loginByOtp(p.phone);
  return { ...p, dealer, token: s.accessToken };
}

async function storeItem(over: Record<string, unknown> = {}) {
  const r = await as(admin.token).post('/api/v1/admin/life-store/products', {
    name: `Heavy Duty Roller Kit ${Math.random().toString(36).slice(2, 7)}`, category: 'Tools & Equipment', pointsPrice: 400, stock: 10,
    tag: 'Bestseller', description: '9-inch roller with tray', specifications: [{ label: 'Width', value: '9 in' }], rating: 4.6, ...over,
  });
  expect(r.status).toBe(201);
  return r.body.product as { id: string; name: string; pointsPrice: number; stock: number };
}

const shipping = { recipientName: 'Mohan Lal', recipientPhone: '9876543210', shippingAddress: 'House 14, Shastri Nagar, Jaipur', pincode: '302016' };
const buy = (token: string, items: { productId: string; quantity: number }[]) =>
  as(token).post('/api/v1/painter/life-store/checkout', { items, ...shipping });
const balance = async (id: string) => (await pool.query(`SELECT reward_points FROM painters WHERE id = $1`, [id])).rows[0].reward_points as number;
const stock = async (id: string) => (await pool.query(`SELECT stock FROM life_store_products WHERE id = $1`, [id])).rows[0].stock as number;

describe('Life Store catalogue', () => {
  it('admin CRUD with validation; the public store shows only live items', async () => {
    const bad = await as(admin.token).post('/api/v1/admin/life-store/products', { name: 'X', category: 'Groceries', pointsPrice: 0, stock: -1 });
    expect(bad.status).toBe(400);
    const item = await storeItem();
    const hidden = await storeItem({ active: false });

    const pub = await api().get('/api/v1/life-store/products');
    const ids = pub.body.products.map((p: { id: string }) => p.id);
    expect(ids).toContain(item.id);
    expect(ids).not.toContain(hidden.id);
    expect(pub.body.products.find((p: { id: string }) => p.id === item.id)).toMatchObject({ pointsPrice: 400, inStock: true, rating: 4.6 });

    const upd = await as(admin.token).patch(`/api/v1/admin/life-store/products/${item.id}`, { pointsPrice: 450, stock: 3 });
    expect(upd.body.product).toMatchObject({ pointsPrice: 450, stock: 3 });
    // PUT is accepted too (PRD spelling).
    expect((await api().put(`/api/v1/admin/life-store/products/${item.id}`).set(bearer(admin.token)).send({ stock: 4 })).body.product.stock).toBe(4);

    // An unused item is deleted outright.
    expect((await as(admin.token).del(`/api/v1/admin/life-store/products/${hidden.id}`)).body.removed).toBe(true);
    expect((await pool.query(`SELECT 1 FROM life_store_products WHERE id = $1`, [hidden.id])).rowCount).toBe(0);
  });

  it('uploads a product photo checked by content and serves it publicly', async () => {
    const item = await storeItem();
    const fake = await api().post(`/api/v1/admin/life-store/products/${item.id}/image`).set(bearer(admin.token))
      .attach('image', Buffer.from('<svg onload=alert(1)>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);
    const ok = await api().post(`/api/v1/admin/life-store/products/${item.id}/image`).set(bearer(admin.token))
      .attach('image', PNG, { filename: 'roller.png', contentType: 'image/png' });
    expect(ok.status).toBe(200);
    expect(ok.body.product.imageUrl).toMatch(/^\/life-store\/images\/[0-9a-f-]{36}\.png$/);
    const img = await api().get(`/api/v1${ok.body.product.imageUrl}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await api().get('/api/v1/life-store/images/..%2F..%2Fkawach%2Fx.pdf')).status).toBe(404);
  });

  it('needs lifeStore permissions', async () => {
    const viewer = await createAdmin({ lifeStore: { view: true } });
    expect((await as(viewer.token).get('/api/v1/admin/life-store/products')).status).toBe(200);
    expect((await as(viewer.token).post('/api/v1/admin/life-store/products', { name: 'Gloves', category: 'Safety Gear', pointsPrice: 50, stock: 1 })).status).toBe(403);
  });
});

describe('Life Store checkout', () => {
  it('deducts points and stock atomically and writes the wallet statement', async () => {
    const p = await painterWithPoints(2000);
    const a = await storeItem({ pointsPrice: 400, stock: 5 });
    const b = await storeItem({ pointsPrice: 250, stock: 2, category: 'Safety Gear' });
    const res = await buy(p.token, [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }, { productId: a.id, quantity: 1 }]);
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ status: 'confirmed', totalPoints: 1450, pincode: '302016', recipientName: 'Mohan Lal' });
    expect(res.body.order.orderNumber).toMatch(/^LS-\d{4}-\d+$/);
    expect(res.body.order.items.find((i: { productId: string }) => i.productId === a.id)).toMatchObject({ quantity: 3, lineTotal: 1200 });
    expect(await balance(p.id)).toBe(550);
    expect(await stock(a.id)).toBe(2);
    expect(await stock(b.id)).toBe(1);

    const wallet = await as(p.token).get('/api/v1/painter/wallet');
    expect(wallet.body.summary).toMatchObject({ balance: 550, bonuses: 2000, redeemedStore: 1450 });
    expect(wallet.body.transactions[0]).toMatchObject({ type: 'life_store_redeem', pointsDelta: -1450, balanceAfter: 550 });
    // The address is remembered for next time.
    expect((await as(p.token).get('/api/v1/painter/me')).body.painter).toMatchObject({ pincode: '302016' });
  });

  it('refuses insufficient points or stock and writes nothing', async () => {
    const p = await painterWithPoints(300);
    const item = await storeItem({ pointsPrice: 400, stock: 1 });
    const poor = await buy(p.token, [{ productId: item.id, quantity: 1 }]);
    expect(poor.status).toBe(422);
    expect(poor.body.error).toMatchObject({ code: 'insufficient_points', details: { balance: 300, required: 400, shortfall: 100 } });

    const rich = await painterWithPoints(5000);
    const out = await buy(rich.token, [{ productId: item.id, quantity: 2 }]);
    expect(out.status).toBe(409);
    expect(out.body.error.details.items[0]).toMatchObject({ reason: 'out_of_stock', stock: 1, requested: 2 });
    expect(await stock(item.id)).toBe(1);
    expect(await balance(rich.id)).toBe(5000);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM reward_orders WHERE painter_id IN ($1, $2)`, [p.id, rich.id])).rows[0].n).toBe(0);
  });

  it('concurrent checkouts can neither oversell stock nor overdraw points', async () => {
    const item = await storeItem({ pointsPrice: 100, stock: 3 });
    const buyers = await Promise.all(Array.from({ length: 6 }, () => painterWithPoints(1000)));
    const results = await Promise.all(buyers.map((b) => buy(b.token, [{ productId: item.id, quantity: 1 }])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await stock(item.id)).toBe(0);

    const one = await painterWithPoints(500);
    const many = await storeItem({ pointsPrice: 200, stock: 50 });
    const spends = await Promise.all(Array.from({ length: 5 }, () => buy(one.token, [{ productId: many.id, quantity: 1 }])));
    expect(spends.filter((r) => r.status === 201)).toHaveLength(2);
    expect(await balance(one.id)).toBe(100);
    expect(await stock(many.id)).toBe(48);
  });

  it('painters on hold or with rejected KYC cannot spend', async () => {
    const p = await painterWithPoints(1000);
    const item = await storeItem();
    await as(admin.token).patch(`/api/v1/admin/painters/${p.id}/status`, { status: 'hold' });
    expect((await buy(p.token, [{ productId: item.id, quantity: 1 }])).body.error.code).toBe('painter_on_hold');
    await as(admin.token).patch(`/api/v1/admin/painters/${p.id}/status`, { status: 'active' });
    await as(admin.token).patch(`/api/v1/admin/painters/${p.id}/kyc`, { kycStatus: 'rejected', reason: 'Blurred photo' });
    expect((await buy(p.token, [{ productId: item.id, quantity: 1 }])).body.error.code).toBe('kyc_rejected');
  });

  it('fulfilment: forward only, tracking required to dispatch, cancelling refunds points and stock', async () => {
    const p = await painterWithPoints(1000);
    const item = await storeItem({ pointsPrice: 300, stock: 5 });
    const o1 = (await buy(p.token, [{ productId: item.id, quantity: 1 }])).body.order;
    const o2 = (await buy(p.token, [{ productId: item.id, quantity: 2 }])).body.order;
    expect(await balance(p.id)).toBe(100);
    const set = (id: string, body: object) => as(admin.token).patch(`/api/v1/admin/reward-orders/${id}`, body);

    expect((await set(o1.id, { status: 'processing' })).body.order.status).toBe('processing');
    expect((await set(o1.id, { status: 'dispatched' })).status).toBe(400);
    const sent = await set(o1.id, { status: 'dispatched', carrier: 'Delhivery', trackingNumber: 'DLV1234567' });
    expect(sent.body.order).toMatchObject({ status: 'dispatched', carrier: 'Delhivery', trackingNumber: 'DLV1234567' });
    expect((await set(o1.id, { status: 'cancelled', cancelReason: 'late' })).status).toBe(409);
    expect((await set(o1.id, { status: 'delivered' })).body.order.deliveredAt).toBeTruthy();

    const editor = await createAdmin({ lifeStore: { view: true, edit: true } });
    expect((await as(editor.token).patch(`/api/v1/admin/reward-orders/${o2.id}`, { status: 'cancelled', cancelReason: 'Out of stock at warehouse' })).status).toBe(403);
    const c = await set(o2.id, { status: 'cancelled', cancelReason: 'Out of stock at warehouse' });
    expect(c.body.order.status).toBe('cancelled');
    expect(await balance(p.id)).toBe(700);
    expect(await stock(item.id)).toBe(4);

    // The painter sees their own orders only.
    const mine = await as(p.token).get('/api/v1/painter/life-store/orders');
    expect(mine.body.orders.map((o: { id: string }) => o.id).sort()).toEqual([o1.id, o2.id].sort());
    const other = await painterWithPoints(0);
    expect((await as(other.token).get(`/api/v1/painter/life-store/orders/${o1.id}`)).status).toBe(404);

    // An ordered item is archived, not deleted, so the order history stays intact.
    const del = await as(admin.token).del(`/api/v1/admin/life-store/products/${item.id}`);
    expect(del.body).toMatchObject({ removed: false, archived: true });
    expect((await api().get(`/api/v1/life-store/products/${item.id}`)).status).toBe(404);
    expect((await as(p.token).get(`/api/v1/painter/life-store/orders/${o1.id}`)).body.order.items[0].name).toBe(item.name);
  });
});

describe('Orion Suraksha Kawach', () => {
  const apply = (token: string) =>
    as(token).post('/api/v1/painter/kawach/apply', { nominee: { name: 'Sunita Devi', relation: 'Wife', phone: '9812345678' } });
  const issue = (id: string, file: Buffer = PDF, fields: Record<string, string> = {}) => {
    const req = api().post(`/api/v1/admin/kawach/${id}/issue`).set(bearer(admin.token))
      .field('cardMemberId', fields.cardMemberId ?? `OSK-${id.slice(0, 8)}`)
      .field('policyNumber', fields.policyNumber ?? `POL/${id.slice(0, 8)}`);
    for (const [k, v] of Object.entries(fields)) if (!['cardMemberId', 'policyNumber'].includes(k)) req.field(k, v);
    return req.attach('policyPdf', file, { filename: 'policy.pdf', contentType: 'application/pdf' });
  };

  it('enrolment needs verified KYC and enough points; shows the shortfall', async () => {
    const pending = await painterWithPoints(1000, { kyc: 'pending' });
    expect((await apply(pending.token)).body.error.code).toBe('kyc_not_verified');

    await createProduct(admin.token); // a 20 L loyalty pack (300 pts) for the "buckets needed" estimate
    const poor = await painterWithPoints(120);
    const view = await as(poor.token).get('/api/v1/painter/kawach');
    expect(view.body).toMatchObject({ state: 'not_enrolled', shortfall: 380, canApply: false });
    expect(view.body.blockers.map((b: { code: string }) => b.code)).toContain('insufficient_points');
    expect(view.body).toMatchObject({ referencePackPoints: 300, bucketsNeeded: 2 }); // 380 pts short ÷ 300 per 20 L bucket
    expect((await apply(poor.token)).body.error.code).toBe('insufficient_points');
    expect(await balance(poor.id)).toBe(120);
  });

  it('runs pending → insurer desk → active with PDF; painter downloads it, nobody else can', async () => {
    const p = await painterWithPoints(800);
    const res = await apply(p.token);
    expect(res.status).toBe(201);
    expect(res.body.policy).toMatchObject({ status: 'pending_submission', annualPointsCost: 500, nominee: { name: 'Sunita Devi', relation: 'Wife' } });
    expect(res.body.kawach.state).toBe('pending_submission');
    expect(await balance(p.id)).toBe(300);
    expect((await apply(p.token)).status).toBe(409); // one application at a time
    const id = res.body.policy.id as string;

    expect((await issue(id)).status).toBe(409); // must be forwarded first
    expect((await as(admin.token).post(`/api/v1/admin/kawach/${id}/forward`)).body.policy.status).toBe('submitted_to_insurer');
    expect((await as(p.token).get('/api/v1/painter/kawach')).body.state).toBe('submitted_to_insurer');

    const packet = await as(admin.token).get('/api/v1/admin/kawach/insurer-packet');
    expect(packet.status).toBe(200);
    expect(packet.text).toContain('Sunita Devi');
    expect(packet.text).toContain('123412341234');

    expect((await issue(id, Buffer.from('not a pdf'))).status).toBe(415);
    const issued = await issue(id, PDF, { cardMemberId: 'OSK-778812', policyNumber: 'OSK/2026/000123' });
    expect(issued.status).toBe(200);
    expect(issued.body.policy).toMatchObject({ status: 'active', cardMemberId: 'OSK-778812', policyNumber: 'OSK/2026/000123', hasDocument: true });
    expect(issued.body.policy.issuedDate).toBe(todayIst());

    const view = await as(p.token).get('/api/v1/painter/kawach');
    expect(view.body).toMatchObject({ state: 'active', policy: { id, policyNumber: 'OSK/2026/000123', coverageAmount: 500000 } });
    expect(view.body.blockers.map((b: { code: string }) => b.code)).toContain('already_covered');

    const pdf = await as(p.token).get(`/api/v1/painter/kawach/${id}/document`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(Buffer.compare(pdf.body, PDF)).toBe(0);
    const stranger = await painterWithPoints(0);
    expect((await as(stranger.token).get(`/api/v1/painter/kawach/${id}/document`)).status).toBe(404);
    expect((await api().get(`/api/v1/painter/kawach/${id}/document`)).status).toBe(401);
    expect((await as(admin.token).get(`/api/v1/admin/kawach/${id}/document`)).status).toBe(200);

    expect((await as(p.token).patch('/api/v1/painter/kawach/auto-renew', { autoRenew: false })).body.autoRenew).toBe(false);
  });

  it('premium changes apply to new applications only; cancelling refunds the points paid', async () => {
    const before = await painterWithPoints(1000);
    const a = (await apply(before.token)).body.policy;
    const viewer = await createAdmin({ kawach: { view: true } });
    expect((await as(viewer.token).patch('/api/v1/admin/kawach/settings', { annualPointsCost: 650 })).status).toBe(403);
    expect((await as(admin.token).patch('/api/v1/admin/kawach/settings', { annualPointsCost: 650 })).body.settings.annualPointsCost).toBe(650);
    try {
      const after = await painterWithPoints(1000);
      const b = (await apply(after.token)).body.policy;
      expect(b.annualPointsCost).toBe(650);
      expect(await balance(after.id)).toBe(350);

      const editor = await createAdmin({ kawach: { view: true, edit: true } });
      expect((await as(editor.token).post(`/api/v1/admin/kawach/${a.id}/cancel`, { reason: 'Insurer declined' })).status).toBe(403);
      const c = await as(admin.token).post(`/api/v1/admin/kawach/${a.id}/cancel`, { reason: 'Insurer declined' });
      expect(c.body.policy.status).toBe('cancelled');
      expect(await balance(before.id)).toBe(1000); // refunded the 500 actually paid, not today's 650
      expect((await as(before.token).get('/api/v1/painter/wallet')).body.transactions[0]).toMatchObject({ type: 'kawach_refund', pointsDelta: 500 });
    } finally {
      await as(admin.token).patch('/api/v1/admin/kawach/settings', { annualPointsCost: 500 });
    }
  });

  it('renewal opens 30 days before expiry and starts the day after the old cover ends; sweep expires and auto-renews', async () => {
    const p = await painterWithPoints(2000);
    const first = (await apply(p.token)).body.policy;
    await as(admin.token).post('/api/v1/admin/kawach/forward', { ids: [first.id] });
    await issue(first.id);
    expect((await apply(p.token)).body.error.code).toBe('already_covered');

    // Bring the cover end to 10 days from now: renewal is allowed, cover continues seamlessly.
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 10 WHERE id = $1`, [first.id]);
    const view = await as(p.token).get('/api/v1/painter/kawach');
    expect(view.body).toMatchObject({ state: 'renewal_due', daysLeft: 10, canApply: true });
    const renewal = (await apply(p.token)).body.policy;
    expect(renewal.renewalOf).toBe(first.id);
    await as(admin.token).post(`/api/v1/admin/kawach/${renewal.id}/forward`);
    const issued = (await issue(renewal.id)).body.policy;
    const oldEnd = (await pool.query(`SELECT expiry_date FROM kawach_policies WHERE id = $1`, [first.id])).rows[0].expiry_date as string;
    const next = new Date(`${oldEnd}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    expect(issued.issuedDate).toBe(next.toISOString().slice(0, 10));

    // Sweep: a lapsed cover is marked expired; an auto-renew cover in the window with enough points is renewed.
    const lapsed = await painterWithPoints(600);
    const l = (await apply(lapsed.token)).body.policy;
    await as(admin.token).post(`/api/v1/admin/kawach/${l.id}/forward`);
    await issue(l.id);
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [l.id]);
    expect((await as(lapsed.token).get('/api/v1/painter/kawach')).body.state).toBe('expired');

    const auto = await painterWithPoints(1100);
    const x = (await apply(auto.token)).body.policy;
    await as(admin.token).post(`/api/v1/admin/kawach/${x.id}/forward`);
    await issue(x.id);
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 5 WHERE id = $1`, [x.id]);

    const r = await kawachSweep();
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect((await pool.query(`SELECT status FROM kawach_policies WHERE id = $1`, [l.id])).rows[0].status).toBe('expired');
    const autoView = await as(auto.token).get('/api/v1/painter/kawach');
    expect(autoView.body.state).toBe('pending_submission');
    expect(autoView.body.application.renewalOf).toBe(x.id);
    expect(await balance(auto.id)).toBe(100);
    // Running it again does nothing more.
    await kawachSweep();
    expect(await balance(auto.id)).toBe(100);
  });
});

/** YYYY-MM-DD `years` before today (IST), shifted by `days`. */
function yearsAgo(years: number, days = 0) {
  const d = new Date(`${todayIst()}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const auditOf = async (action: string, entityId: string | null) =>
  (await pool.query(
    `SELECT metadata FROM audit_logs WHERE action = $1 AND entity_id IS NOT DISTINCT FROM $2 ORDER BY id DESC LIMIT 1`,
    [action, entityId],
  )).rows[0]?.metadata;

describe('Orion Suraksha Kawach · GHI family floater and cover edits', () => {
  const nominee = { name: 'Sunita Devi', relation: 'Wife', phone: '9812345678' };
  const family = [
    { name: 'Sunita Devi', relation: 'spouse', dob: '1990-04-12' },
    { name: 'Raju Kumar', relation: 'son', dob: yearsAgo(10) },
    { name: 'Pinky Kumari', relation: 'daughter', dob: yearsAgo(6, 40) },
  ];
  const apply = (token: string, members?: object[]) =>
    as(token).post('/api/v1/painter/kawach/apply', members === undefined ? { nominee } : { nominee, members });
  const issue = (id: string) =>
    api().post(`/api/v1/admin/kawach/${id}/issue`).set(bearer(admin.token))
      .field('cardMemberId', `OSK-${id.slice(0, 8)}`).field('policyNumber', `POL/${id.slice(0, 8)}`)
      .attach('policyPdf', PDF, { filename: 'policy.pdf', contentType: 'application/pdf' });

  it('plan-wide cover is editable next to the premium, applies to new applications only, and is audited', async () => {
    const before = await painterWithPoints(1000);
    const a = (await apply(before.token)).body.policy;
    expect(a.coverageAmount).toBe(500000);

    const viewer = await createAdmin({ kawach: { view: true } });
    expect((await as(viewer.token).patch('/api/v1/admin/kawach/settings', { coverageAmount: 750000 })).status).toBe(403);
    expect((await as(admin.token).patch('/api/v1/admin/kawach/settings', {})).status).toBe(400);
    expect((await as(admin.token).patch('/api/v1/admin/kawach/settings', { coverageAmount: 0 })).status).toBe(400);
    expect((await as(admin.token).patch('/api/v1/admin/kawach/settings', { coverageAmount: 750000.5 })).status).toBe(400);

    const r = await as(admin.token).patch('/api/v1/admin/kawach/settings', { coverageAmount: 750000 });
    try {
      expect(r.status).toBe(200);
      expect(r.body.settings).toMatchObject({ coverageAmount: 750000, annualPointsCost: 500 }); // premium untouched
      expect(await auditOf('kawach.settings', null)).toMatchObject({ from: 500, to: 500, coverageFrom: 500000, coverageTo: 750000 });

      // Both together, like the admin dialog sends them.
      const both = await as(admin.token).patch('/api/v1/admin/kawach/settings', { annualPointsCost: 600, coverageAmount: 800000 });
      expect(both.body.settings).toMatchObject({ coverageAmount: 800000, annualPointsCost: 600 });

      const after = await painterWithPoints(1000);
      const b = (await apply(after.token)).body.policy;
      expect(b).toMatchObject({ coverageAmount: 800000, annualPointsCost: 600 });
      expect((await as(admin.token).get(`/api/v1/admin/kawach/${a.id}`)).body.policy.coverageAmount).toBe(500000); // existing one keeps its cover
      expect((await as(after.token).get('/api/v1/painter/kawach')).body.application.coverageAmount).toBe(800000);
    } finally {
      await as(admin.token).patch('/api/v1/admin/kawach/settings', { annualPointsCost: 500, coverageAmount: 500000 });
    }
  });

  it('HQ edits the cover of one policy with a reason; audited, shown in the insurer packet and the painter app', async () => {
    const p = await painterWithPoints(1000);
    const k = (await apply(p.token)).body.policy;
    const url = `/api/v1/admin/kawach/${k.id}/coverage`;

    const viewer = await createAdmin({ kawach: { view: true } });
    expect((await as(viewer.token).patch(url, { coverageAmount: 300000, reason: 'Insurer revised sum insured' })).status).toBe(403);
    expect((await as(admin.token).patch(url, { coverageAmount: 300000 })).status).toBe(400); // reason required
    expect((await as(admin.token).patch(url, { coverageAmount: 300000, reason: 'x' })).status).toBe(400);
    expect((await as(admin.token).patch(url, { coverageAmount: -5, reason: 'Insurer revised sum insured' })).status).toBe(400);
    expect((await as(admin.token).patch(url, { coverageAmount: 500000, reason: 'Same amount' })).status).toBe(400);

    const r = await as(admin.token).patch(url, { coverageAmount: 300000, reason: 'Insurer revised sum insured' });
    expect(r.status).toBe(200);
    expect(r.body.policy).toMatchObject({ id: k.id, coverageAmount: 300000, status: 'pending_submission' });
    expect(await auditOf('kawach.coverage', k.id)).toEqual({ from: 500000, to: 300000, reason: 'Insurer revised sum insured' });
    // Plan-wide cover is unchanged.
    expect((await as(admin.token).get('/api/v1/admin/kawach/settings')).body.settings.coverageAmount).toBe(500000);

    await as(admin.token).post(`/api/v1/admin/kawach/${k.id}/forward`);
    const packet = await as(admin.token).get('/api/v1/admin/kawach/insurer-packet');
    const row = packet.text.split('\r\n').find((l) => l.includes(k.id));
    expect(row).toContain('300000.00');

    await issue(k.id);
    // Still editable while active.
    expect((await as(admin.token).patch(url, { coverageAmount: 400000, reason: 'Top-up agreed with insurer' })).body.policy.coverageAmount).toBe(400000);
    expect((await as(p.token).get('/api/v1/painter/kawach')).body.policy).toMatchObject({ id: k.id, coverageAmount: 400000 });

    // Not once the cover has ended …
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [k.id]);
    expect((await as(admin.token).patch(url, { coverageAmount: 450000, reason: 'Too late' })).body.error.code).toBe('invalid_transition');
    // … nor on a cancelled application.
    const q = await painterWithPoints(600);
    const c = (await apply(q.token)).body.policy;
    await as(admin.token).post(`/api/v1/admin/kawach/${c.id}/cancel`, { reason: 'Insurer declined' });
    const res = await as(admin.token).patch(`/api/v1/admin/kawach/${c.id}/coverage`, { coverageAmount: 450000, reason: 'Too late' });
    expect(res.status).toBe(409);
  });

  it('captures family members (spouse + children) with limits and checks, shown to HQ and in the insurer packet', async () => {
    const p = await painterWithPoints(1000);
    const bad: [string, object[]][] = [
      ['two spouses', [family[0], { name: 'Second Wife', relation: 'spouse', dob: '1992-01-01' }]],
      ['five children', [1, 2, 3, 4, 5].map((i) => ({ name: `Child ${i}`, relation: i % 2 ? 'son' : 'daughter', dob: yearsAgo(i) }))],
      ['future DOB', [{ name: 'Baby Kumar', relation: 'son', dob: yearsAgo(0, 3) }]],
      ['child aged 25', [{ name: 'Grown Son', relation: 'son', dob: yearsAgo(25) }]],
      ['short name', [{ name: 'A', relation: 'daughter', dob: yearsAgo(4) }]],
      ['long name', [{ name: 'A'.repeat(101), relation: 'daughter', dob: yearsAgo(4) }]],
      ['unknown relation', [{ name: 'Kamla Devi', relation: 'mother', dob: '1960-01-01' }]],
      ['bad date', [{ name: 'Raju Kumar', relation: 'son', dob: '2015-02-30' }]],
    ];
    for (const [label, members] of bad) {
      const r = await apply(p.token, members);
      expect(r.status, label).toBe(400);
      expect(r.body.error.code, label).toBe('validation_error');
    }
    expect(await balance(p.id)).toBe(1000); // nothing deducted

    // A child just under 25 and a newborn today are fine.
    const view = (await as(p.token).get('/api/v1/painter/kawach')).body;
    expect(view.memberLimits).toEqual({ maxSpouses: 1, maxChildren: 4, maxChildAgeYears: 25 });
    expect(view.savedMembers).toEqual([]);
    const members = [...family, { name: 'Elder Son', relation: 'son', dob: yearsAgo(25, 1) }, { name: 'Baby Kumari', relation: 'daughter', dob: todayIst() }];
    const res = await apply(p.token, members);
    expect(res.status).toBe(201);
    expect(res.body.policy.members).toEqual(members);
    expect((await as(admin.token).get(`/api/v1/admin/kawach/${res.body.policy.id}`)).body.policy.members).toEqual(members);

    const packet = await as(admin.token).get('/api/v1/admin/kawach/insurer-packet').query({ status: 'pending_submission' });
    expect(packet.text.split('\r\n')[0]).toContain('Family Members');
    const row = packet.text.split('\r\n').find((l) => l.includes(res.body.policy.id))!;
    expect(row).toContain(`Spouse: Sunita Devi (1990-04-12); Son: Raju Kumar (${family[1].dob}); Daughter: Pinky Kumari (${family[2].dob})`);
    expect(row).toContain('GHI Family Floater,6,'); // painter + 5 members

    // Painter alone is still allowed.
    const solo = await painterWithPoints(600);
    const s = await apply(solo.token, []);
    expect(s.status).toBe(201);
    expect(s.body.policy.members).toEqual([]);
  });

  it('a renewal defaults to the previous policy\'s members (dropping children who aged out); explicit members win', async () => {
    const p = await painterWithPoints(3000);
    const first = (await apply(p.token, family)).body.policy;
    await as(admin.token).post(`/api/v1/admin/kawach/${first.id}/forward`);
    await issue(first.id);
    // One more child on the old policy who has since turned 25 (added directly: the API would refuse it).
    const aged = { name: 'Old Son', relation: 'son', dob: yearsAgo(26) };
    await pool.query(`UPDATE kawach_policies SET members = members || $2::jsonb, expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 10 WHERE id = $1`,
      [first.id, JSON.stringify([aged])]);

    const view = (await as(p.token).get('/api/v1/painter/kawach')).body;
    expect(view.state).toBe('renewal_due');
    expect(view.savedMembers).toEqual(family); // pre-fills the app form

    const renewal = (await apply(p.token)).body.policy; // no members sent
    expect(renewal.renewalOf).toBe(first.id);
    expect(renewal.members).toEqual(family);

    // Next year the painter changes the family list explicitly.
    await as(admin.token).post(`/api/v1/admin/kawach/${renewal.id}/forward`);
    await issue(renewal.id);
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 5 WHERE id = $1`, [renewal.id]);
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1 WHERE id = $1`, [first.id]);
    const changed = (await apply(p.token, [family[0]])).body.policy;
    expect(changed.renewalOf).toBe(renewal.id);
    expect(changed.members).toEqual([family[0]]);

    // The auto-renew sweep keeps the members too.
    const auto = await painterWithPoints(1100);
    const x = (await apply(auto.token, family.slice(0, 2))).body.policy;
    await as(admin.token).post(`/api/v1/admin/kawach/${x.id}/forward`);
    await issue(x.id);
    await pool.query(`UPDATE kawach_policies SET expiry_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 5 WHERE id = $1`, [x.id]);
    await kawachSweep();
    const autoView = (await as(auto.token).get('/api/v1/painter/kawach')).body;
    expect(autoView.application).toMatchObject({ renewalOf: x.id, members: family.slice(0, 2) });
  });
});

describe('Painters Directory', () => {
  it('enrols painters, enforces unique phones, and verifies KYC only with a document', async () => {
    const dealer = await createDealer({ region: 'West' });
    const other = await createDealer();
    const body = { name: 'Ravi Kumar', phone: '+91 93123 45678', mappedDealerId: dealer.id, city: 'Pune', nomineeName: 'Asha', nomineeRelation: 'Mother', nomineePhone: '9898989898' };
    const created = await as(admin.token).post('/api/v1/admin/painters', body);
    expect(created.status).toBe(201);
    expect(created.body.painter).toMatchObject({ phone: '9312345678', region: 'West', kycStatus: 'pending', status: 'active', dealerId: dealer.id });
    expect((await as(admin.token).post('/api/v1/admin/painters', { ...body, phone: other.phone })).status).toBe(409);
    const id = created.body.painter.id as string;

    expect((await as(admin.token).patch(`/api/v1/admin/painters/${id}/kyc`, { kycStatus: 'verified' })).body.error.code).toBe('kyc_incomplete');
    await as(admin.token).patch(`/api/v1/admin/painters/${id}`, { kycDocType: 'PAN', kycDocNumber: 'ABCDE1234F' });
    expect((await as(admin.token).patch(`/api/v1/admin/painters/${id}/kyc`, { kycStatus: 'rejected' })).status).toBe(400); // reason needed
    const v = await as(admin.token).patch(`/api/v1/admin/painters/${id}/kyc`, { kycStatus: 'verified' });
    expect(v.body.painter).toMatchObject({ kycStatus: 'verified' });
    expect(v.body.painter.kycVerifiedBy).toBeTruthy();

    // Changing the document sends KYC back to pending.
    const changed = await as(admin.token).patch(`/api/v1/admin/painters/${id}`, { kycDocNumber: 'ABCDE9999F' });
    expect(changed.body.painter.kycStatus).toBe('pending');
    // Unrelated edits do not.
    await as(admin.token).patch(`/api/v1/admin/painters/${id}/kyc`, { kycStatus: 'verified' });
    expect((await as(admin.token).patch(`/api/v1/admin/painters/${id}`, { city: 'Pimpri' })).body.painter.kycStatus).toBe('verified');

    // List masks KYC numbers; archived painters drop out of the default list.
    const list = await as(admin.token).get('/api/v1/admin/painters').query({ search: 'Ravi Kumar' });
    expect(list.body.painters[0].kycDocNumber).toBe('••••••999F');
    await as(admin.token).patch(`/api/v1/admin/painters/${id}/status`, { status: 'archived' });
    expect((await as(admin.token).get('/api/v1/admin/painters').query({ search: 'Ravi Kumar' })).body.painters).toHaveLength(0);
    expect((await api().post('/api/v1/auth/otp/send').send({ phone: '9312345678' })).status).toBe(404);
  });

  it('HQ points bonus and adjustments go through the wallet; adjustments cannot go negative', async () => {
    const p = await painterWithPoints(100);
    const editor = await createAdmin({ painters: { view: true, edit: true } });
    expect((await as(editor.token).post(`/api/v1/admin/painters/${p.id}/points`, { type: 'admin_bonus', points: 50, reason: 'Diwali bonus' })).status).toBe(403);
    expect((await as(admin.token).post(`/api/v1/admin/painters/${p.id}/points`, { type: 'admin_bonus', points: -5, reason: 'x' })).status).toBe(400);
    expect((await as(admin.token).post(`/api/v1/admin/painters/${p.id}/points`, { type: 'admin_adjustment', points: -500, reason: 'Correction' })).body.error.code).toBe('insufficient_points');
    expect((await as(admin.token).post(`/api/v1/admin/painters/${p.id}/points`, { type: 'admin_adjustment', points: -40, reason: 'Correction' })).body.balance).toBe(60);
    const detail = await as(admin.token).get(`/api/v1/admin/painters/${p.id}`);
    expect(detail.body.wallet.map((w: { type: string }) => w.type)).toEqual(['admin_adjustment', 'admin_bonus']);
  });
});

describe('painter app and role separation', () => {
  it('home dashboard, language preference, and roles cannot cross', async () => {
    const p = await painterWithPoints(0);
    const me = await as(p.token).get('/api/v1/painter/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ painter: { id: p.id, rewardPoints: 0, dealer: { id: p.dealer.id } }, kawach: { state: 'not_enrolled' } });
    expect(me.body.month.milestone).toMatchObject({ previous: 0, next: 100 });
    expect((await as(p.token).patch('/api/v1/painter/me', { preferredLanguage: 'en' })).body.preferredLanguage).toBe('en');
    expect((await as(p.token).patch('/api/v1/painter/me', { preferredLanguage: 'fr' })).status).toBe(400);

    const d = await loginByOtp(p.dealer.phone);
    expect((await as(d.accessToken).get('/api/v1/painter/me')).status).toBe(403);
    expect((await as(p.token).get('/api/v1/dealer/me')).status).toBe(403);
    expect((await as(p.token).get('/api/v1/admin/life-store/products')).status).toBe(403);
    expect((await as(admin.token).get('/api/v1/painter/me')).status).toBe(403);
  });
});

/**
 * PRD Phase 3 acceptance: painters can redeem points for Life Store items and Kawach coverage;
 * Admin uploads the policy PDF and it appears in the Painter App.
 */
describe('Phase 3 acceptance', () => {
  it('scan → points → Life Store item + Kawach cover → policy PDF visible in the painter app', async () => {
    // Points are earned the real way: dealer counter scans of genuine coupons.
    const product = await createProduct(admin.token); // 300 points per coupon
    const { codes } = await createBatch(admin.token, product.id, { totalQrCount: 5 });
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    await pool.query(`UPDATE painters SET kyc_doc_type = 'Aadhaar', kyc_doc_number = '999988887777' WHERE id = $1`, [painter.id]);
    const d = await loginByOtp(dealer.phone);
    for (const c of codes.slice(0, 4)) {
      const r = await as(d.accessToken).post('/api/v1/dealer/qr/redeem', { tokenOrSerial: c.encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: 'counter-1' });
      expect(r.status).toBe(200);
    }
    const s = await loginByOtp(painter.phone);
    expect(s.role).toBe('painter');
    const app = as(s.accessToken);
    expect((await app.get('/api/v1/painter/me')).body.painter.rewardPoints).toBe(1200);

    // Life Store redemption.
    const item = await storeItem({ pointsPrice: 450, stock: 2, name: 'Safety Helmet Pro', category: 'Safety Gear' });
    const order = await buy(s.accessToken, [{ productId: item.id, quantity: 1 }]);
    expect(order.status).toBe(201);

    // Kawach enrolment with the remaining points.
    const k = await app.post('/api/v1/painter/kawach/apply', { nominee: { name: 'Kamla', relation: 'Mother', phone: '9811122233' } });
    expect(k.status).toBe(201);
    expect((await app.get('/api/v1/painter/me')).body.painter.rewardPoints).toBe(1200 - 450 - 500);

    // HQ forwards to the insurer desk and issues the card with the PDF.
    const desk = await as(admin.token).get('/api/v1/admin/kawach').query({ status: 'pending_submission', search: painter.phone });
    expect(desk.body.policies.map((p: { id: string }) => p.id)).toContain(k.body.policy.id);
    await as(admin.token).post('/api/v1/admin/kawach/forward', { ids: [k.body.policy.id] });
    const issued = await api().post(`/api/v1/admin/kawach/${k.body.policy.id}/issue`).set(bearer(admin.token))
      .field('cardMemberId', 'OSK-ACC-0001').field('policyNumber', 'OSK/ACC/0001')
      .attach('policyPdf', PDF, { filename: 'OSK-ACC-0001.pdf', contentType: 'application/pdf' });
    expect(issued.status).toBe(200);

    // The painter app now shows the active card and serves the exact PDF.
    const view = await app.get('/api/v1/painter/kawach');
    expect(view.body).toMatchObject({ state: 'active', policy: { cardMemberId: 'OSK-ACC-0001', policyNumber: 'OSK/ACC/0001', hasDocument: true } });
    const pdf = await app.get(`/api/v1/painter/kawach/${view.body.policy.id}/document`).buffer(true);
    expect(Buffer.compare(pdf.body, PDF)).toBe(0);

    // The timeline tells the whole story, scans with product, batch, dealer and cash.
    const tl = await app.get('/api/v1/painter/timeline');
    expect(tl.body.items.map((i: { type: string }) => i.type)).toEqual(['kawach_renewal', 'life_store_redeem', 'qr_scan', 'qr_scan', 'qr_scan', 'qr_scan']);
    expect(tl.body.items[2].scan).toMatchObject({ cashPaid: 150, dealerName: expect.any(String), batchNumber: expect.any(String) });
    expect(tl.body.items[0].kawach).toMatchObject({ status: 'active' });
  });
});
