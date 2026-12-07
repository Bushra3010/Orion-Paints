import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { api, bearer, createAdmin, createDealer, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string; sku: string }; // dealer price 7900, 20 L

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(async () => {
  await pool.end();
});

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body: unknown = {}) => api().post(url).set(bearer(token)).send(body as object),
  patch: (url: string, body: unknown = {}) => api().patch(url).set(bearer(token)).send(body as object),
});
async function dealerWithBills(quantities: number[]) {
  const dealer = await createDealer({ creditLimit: 1_000_000 });
  const s = await loginByOtp(dealer.phone);
  const ids: string[] = [];
  for (const [i, q] of quantities.entries()) {
    const o = await as(s.accessToken).post('/api/v1/dealer/orders', { items: [{ productId: product.id, quantity: q }], deliveryAddress: 'Plot 12, MI Road, Jaipur 302001' });
    expect(o.status).toBe(201);
    await pool.query(`UPDATE factory_orders SET created_at = NOW() - make_interval(days => $2) WHERE id = $1`, [o.body.order.id, 30 - i]);
    ids.push(o.body.order.id);
  }
  return { dealer, session: s, ids };
}
const pay = (dealerId: string, body: object) => as(admin.token).post(`/api/v1/admin/dealers/${dealerId}/payments`, body);
const dn = (dealerId: string, body: object) => as(admin.token).post(`/api/v1/admin/dealers/${dealerId}/debit-notes`, body);

describe('ML pack sizes', () => {
  it('accepts ML products, stored in litres, and counts them as litres', async () => {
    const r = await as(admin.token).post('/api/v1/admin/products', {
      sku: `ML${Date.now() % 100000}`, name: 'Orion Stainer 200 ML', category: 'Other', packSize: '200 ML', unit: 'ML', packVolumeLitres: 0.2,
      mrp: 120, dealerPrice: 95, defaultCashValue: 2, defaultPointsValue: 2,
    });
    expect(r.status).toBe(201);
    expect(r.body.product).toMatchObject({ unit: 'ML', packSize: '200 ML' });
    expect(Number(r.body.product.packVolumeLitres)).toBe(0.2);
  });
});

describe('cash payments', () => {
  it('records cash without a UTR and clears bills like any receipt', async () => {
    const { dealer } = await dealerWithBills([1]);
    const r = await pay(dealer.id, { amount: 7900, mode: 'cash' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ totalDue: 0, openBills: [] });
    const ledger = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(ledger.body.entries[0]).toMatchObject({ type: 'payment', paymentMode: 'cash', description: 'Cash' });
  });
});

describe('debit notes', () => {
  it('a DN linked to a bill raises that bill and shows in its particulars', async () => {
    const { dealer, ids } = await dealerWithBills([1, 1]); // 7,900 + 7,900
    const before = Number((await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [dealer.id])).rows[0].credit_available);
    const r = await dn(dealer.id, { amount: 1200, particulars: '2 × 1 L primer sent with the bill', orderId: ids[0] });
    expect(r.status).toBe(201);
    expect(r.body.dnNumber).toMatch(/^DN-\d{6}-/);
    expect(r.body.openBills.map((b: { id: string; amount: number; due: number; debitNotes: number }) => [b.id, b.amount, b.due, b.debitNotes]))
      .toEqual([[ids[0], 9100, 9100, 1200], [ids[1], 7900, 7900, 0]]);
    expect(Number(r.body.creditAvailable)).toBe(before - 1200);
    const ledger = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(ledger.body.entries[0]).toMatchObject({ type: 'debit_note', amount: 1200, referenceNo: r.body.dnNumber });
    expect(ledger.body.entries[0].description).toContain('Debit note');
    // Payments clear the bill including its DN before moving on.
    const p = await pay(dealer.id, { amount: 10_000, mode: 'bank', reference: 'UTR-DN-0001' });
    expect(p.body.openBills.map((b: { id: string; due: number }) => [b.id, b.due])).toEqual([[ids[1], 7000]]);
  });

  it('a stand-alone DN is its own due item; it can be paid directly and survives a cancelled bill', async () => {
    const { dealer, ids } = await dealerWithBills([1]);
    const loose = await dn(dealer.id, { amount: 500, particulars: 'Freight for urgent re-delivery' });
    const item = loose.body.openBills.find((b: { kind: string }) => b.kind === 'debit_note');
    expect(item).toMatchObject({ amount: 500, due: 500, orderNumber: loose.body.dnNumber });
    const paid = await pay(dealer.id, { amount: 500, mode: 'cash', billId: item.id });
    expect(paid.body.openBills.map((b: { id: string }) => b.id)).toEqual([ids[0]]);
    // DN linked to a bill that is then cancelled stays owed on its own.
    await dn(dealer.id, { amount: 300, particulars: 'Extra rollers', orderId: ids[0] });
    const cancel = await as(admin.token).patch(`/api/v1/admin/orders/${ids[0]}`, { status: 'cancelled', cancelReason: 'Dealer cancelled' });
    expect(cancel.status).toBe(200);
    const ledger = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(ledger.body.openBills.map((b: { kind: string; due: number }) => [b.kind, b.due])).toEqual([['debit_note', 300]]);
    expect(ledger.body.totalDue).toBe(300);
  });

  it('validates the bill, the amount and the permission', async () => {
    const { dealer } = await dealerWithBills([1]);
    const other = await dealerWithBills([1]);
    expect((await dn(dealer.id, { amount: 100, particulars: 'x', orderId: other.ids[0] })).status).toBe(400);
    expect((await dn(dealer.id, { amount: 100, particulars: 'Other dealer bill', orderId: other.ids[0] })).status).toBe(404);
    expect((await dn(dealer.id, { amount: 0, particulars: 'Zero' })).status).toBe(400);
    const viewer = await createAdmin({ dealers: { view: true, edit: false, approve: false, export: false } });
    expect((await as(viewer.token).post(`/api/v1/admin/dealers/${dealer.id}/debit-notes`, { amount: 10, particulars: 'No permission' })).status).toBe(403);
  });
});

describe('daily payment collection', () => {
  it('totals the day dealer-wise, separates adjustments, and keeps a day-by-day trend', async () => {
    const a = await dealerWithBills([1]);
    const b = await dealerWithBills([1]);
    await pay(a.dealer.id, { amount: 3000, mode: 'bank', reference: 'UTR-COL-0001' });
    await pay(a.dealer.id, { amount: 1000, mode: 'cash' });
    await pay(b.dealer.id, { amount: 2500, mode: 'cash' });
    await pay(b.dealer.id, { amount: 400, mode: 'cn', reference: 'CN adj' });
    // One receipt yesterday.
    const y = await pay(b.dealer.id, { amount: 700, mode: 'cash' });
    expect(y.status).toBe(201);
    await pool.query(`UPDATE dealer_ledger_entries SET created_at = created_at - INTERVAL '1 day'
                      WHERE id = (SELECT id FROM dealer_ledger_entries WHERE dealer_id = $1 AND amount = -700)`, [b.dealer.id]);

    const r = await as(admin.token).get('/api/v1/admin/collections');
    expect(r.status).toBe(200);
    const mine = r.body.byDealer.filter((d: { dealerId: string }) => [a.dealer.id, b.dealer.id].includes(d.dealerId));
    expect(mine.map((d: { dealerId: string; collected: number; adjusted: number }) => [d.dealerId, d.collected, d.adjusted]))
      .toEqual([[a.dealer.id, 4000, 0], [b.dealer.id, 2500, 400]]);
    expect(r.body.totals.collected).toBeGreaterThanOrEqual(6500);
    expect(r.body.byMode.find((m: { mode: string }) => m.mode === 'cash').amount).toBeGreaterThanOrEqual(3500);
    expect(r.body.trend).toHaveLength(30);
    expect(r.body.trend.at(-1).date).toBe(r.body.today);

    const yesterday = r.body.trend.at(-2).date;
    const old = await as(admin.token).get(`/api/v1/admin/collections?date=${yesterday}`);
    expect(old.body.entries.filter((e: { dealerId: string }) => e.dealerId === b.dealer.id).map((e: { amount: number }) => e.amount)).toEqual([700]);
  });
});
