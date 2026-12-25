import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { fullPermissions } from '../src/middleware/auth.js';
import { PRODUCT_CATEGORIES } from '../src/routes/adminProducts.js';
import { api, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string; sku: string }; // dealer price 7900, 20 L

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(async () => {
  await pool.query(`UPDATE cn_settings SET posting_mode = 'approval' WHERE id = 1`);
  await pool.end();
});

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body: unknown = {}) => api().post(url).set(bearer(token)).send(body as object),
  patch: (url: string, body: unknown = {}) => api().patch(url).set(bearer(token)).send(body as object),
});
const order = (token: string, quantity: number) =>
  as(token).post('/api/v1/dealer/orders', { items: [{ productId: product.id, quantity }], deliveryAddress: 'Plot 12, MI Road, Jaipur 302001' });
const credit = async (dealerId: string) => (await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [dealerId])).rows[0].credit_available;
/** Places orders on separate days (oldest first) so bill order is deterministic. */
async function dealerWithBills(quantities: number[]) {
  const dealer = await createDealer({ creditLimit: 1_000_000 });
  const s = await loginByOtp(dealer.phone);
  const ids: string[] = [];
  for (const [i, q] of quantities.entries()) {
    const o = await order(s.accessToken, q);
    expect(o.status).toBe(201);
    await pool.query(`UPDATE factory_orders SET created_at = NOW() - make_interval(days => $2) WHERE id = $1`, [o.body.order.id, 30 - i]);
    ids.push(o.body.order.id);
  }
  return { dealer, session: s, ids };
}

describe('product categories', () => {
  it('only Orion categories are accepted', async () => {
    expect(PRODUCT_CATEGORIES).toEqual(['Interior Emulsion', 'Interior Washable Emulsion', 'Interior Luxury Emulsion', 'Exterior Emulsion',
      'Exterior Premium Emulsion', 'Hi-Gloss Enamel', 'Primer', 'Wall Putty (Powder)', 'Cement (Powder)', 'Waterproofing',
      'Hardware & Accessories', 'Other']);
    const bad = await as(admin.token).post('/api/v1/admin/products', {
      sku: `X${Date.now() % 100000}`, name: 'Old category', category: 'Wall Putty', packSize: '40 Kg', unit: 'Kg', packVolumeLitres: 40,
      mrp: 10, dealerPrice: 9, defaultCashValue: 1, defaultPointsValue: 1,
    });
    expect(bad.status).toBe(400);
    const list = await as(admin.token).get('/api/v1/admin/products');
    expect(list.body.categories).toEqual([...PRODUCT_CATEGORIES]);
  });
});

describe('payments: modes and bill-wise settlement', () => {
  it('needs a UTR for bank transfers; other modes record without one', async () => {
    const { dealer } = await dealerWithBills([1]);
    const noUtr = await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 1000, mode: 'bank' });
    expect(noUtr.status).toBe(400);
    for (const mode of ['cn', 'rebate', 'cd']) {
      expect((await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 100, mode })).status).toBe(201);
    }
    const ledger = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(ledger.body.entries.filter((e: { type: string }) => e.type === 'payment').map((e: { paymentMode: string }) => e.paymentMode).sort())
      .toEqual(['cd', 'cn', 'rebate']);
    expect(ledger.body.paymentModes.map((m: { value: string }) => m.value)).toEqual(['cn', 'rebate', 'bank', 'cash', 'cd']);
  });

  it('without a bill, payments clear the oldest bills first and the excess stays on account', async () => {
    const { dealer, ids } = await dealerWithBills([1, 2]); // bills of 7,900 and 15,800
    const r = await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 10_000, mode: 'bank', reference: 'UTR-778899' });
    expect(r.status).toBe(201);
    expect(r.body.openBills.map((b: { id: string; due: number }) => [b.id, b.due])).toEqual([[ids[1], 13_700]]);
    expect(r.body.totalDue).toBe(13_700);
    const over = await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 20_000, mode: 'bank', reference: 'UTR-778900' });
    expect(over.body).toMatchObject({ totalDue: 0, onAccount: 6300, openBills: [] });
    // The advance clears the next bill as soon as it is raised.
    const s = await loginByOtp(dealer.phone);
    await order(s.accessToken, 1);
    const after = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(after.body).toMatchObject({ onAccount: 0, totalDue: 1600 });
  });

  it('a payment against a chosen bill clears that bill first, then flows to the oldest', async () => {
    const { dealer, ids } = await dealerWithBills([1, 2, 1]); // 7,900 / 15,800 / 7,900
    const r = await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`,
      { amount: 20_000, mode: 'bank', reference: 'UTR-445566', billId: ids[1] });
    // 15,800 on the chosen bill, the remaining 4,200 on the oldest bill.
    expect(r.body.openBills.map((b: { id: string; due: number }) => [b.id, b.due])).toEqual([[ids[0], 3700], [ids[2], 7900]]);
    const ledger = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    const pay = ledger.body.entries.find((e: { type: string }) => e.type === 'payment');
    expect(pay.settledBills.map((b: { amount: number }) => b.amount)).toEqual([4200, 15_800]);
    const other = await createDealer();
    const os = await loginByOtp(other.phone);
    const foreign = (await order(os.accessToken, 1)).body.order.id;
    expect((await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 10, mode: 'cd', billId: foreign })).status).toBe(404);
  });

  it('cancelling a part-paid bill puts the money back on account and onto the next bill', async () => {
    const { dealer, ids } = await dealerWithBills([1, 1]);
    await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 5000, mode: 'rebate', billId: ids[0] });
    await as(admin.token).patch(`/api/v1/admin/orders/${ids[0]}`, { status: 'cancelled', cancelReason: 'Dealer changed mind' });
    const l = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    expect(l.body.openBills.map((b: { id: string; due: number }) => [b.id, b.due])).toEqual([[ids[1], 2900]]);
    expect(l.body.totalDue - l.body.onAccount).toBe(l.body.outstanding);
  });
});

describe('order edit: partial fulfilment and back-orders', () => {
  it('splits the unfulfilled part into a pending back-order the dealer can see, keeping credit reserved', async () => {
    const dealer = await createDealer({ creditLimit: 500_000 });
    const s = await loginByOtp(dealer.phone);
    const o = (await order(s.accessToken, 10)).body.order; // 79,000
    const before = await credit(dealer.id);
    const item = o.items[0];
    expect((await as(admin.token).post(`/api/v1/admin/orders/${o.id}/split`, { items: [{ itemId: item.id, fulfilQuantity: 11 }] })).status).toBe(400);
    expect((await as(admin.token).post(`/api/v1/admin/orders/${o.id}/split`, { items: [{ itemId: item.id, fulfilQuantity: 10 }] })).status).toBe(400);

    const r = await as(admin.token).post(`/api/v1/admin/orders/${o.id}/split`, { items: [{ itemId: item.id, fulfilQuantity: 6 }], note: 'LUX20 short at depot' });
    expect(r.status).toBe(201);
    expect(r.body.order).toMatchObject({ status: 'submitted', grandTotal: 47_400, revisionNote: 'LUX20 short at depot' });
    expect(r.body.order.items[0].quantity).toBe(6);
    expect(r.body.backorder).toMatchObject({ status: 'backorder', orderNumber: `${o.orderNumber}-B1`, grandTotal: 31_600, backorderOfNumber: o.orderNumber });
    expect(r.body.backorder.items[0].quantity).toBe(4);
    expect(r.body.order.backorders).toEqual([expect.objectContaining({ orderNumber: `${o.orderNumber}-B1`, status: 'backorder' })]);
    expect(await credit(dealer.id)).toBe(before); // value stays reserved

    const mine = await as(s.accessToken).get('/api/v1/dealer/orders');
    expect(mine.body.orders.find((x: { id: string }) => x.id === r.body.backorder.id)).toMatchObject({ status: 'backorder' });
    const stmt = await as(s.accessToken).get('/api/v1/dealer/statement');
    expect(stmt.body.pendingOrders.map((x: { status: string }) => x.status).sort()).toEqual(['backorder', 'submitted']);

    // Released to the factory when stock is back, then it follows the normal flow.
    const rel = await as(admin.token).patch(`/api/v1/admin/orders/${r.body.backorder.id}`, { status: 'submitted' });
    expect(rel.body.order).toMatchObject({ status: 'submitted' });
    expect(rel.body.order.releasedAt).toBeTruthy();
    expect((await as(admin.token).patch(`/api/v1/admin/orders/${r.body.backorder.id}`, { status: 'submitted' })).status).toBe(409);
  });

  it('parks a whole order as a back-order; dispatched orders cannot be edited; a back-order can be cancelled', async () => {
    const dealer = await createDealer({ creditLimit: 500_000 });
    const s = await loginByOtp(dealer.phone);
    const o = (await order(s.accessToken, 2)).body.order;
    const before = await credit(dealer.id);
    const r = await as(admin.token).post(`/api/v1/admin/orders/${o.id}/split`, { items: [{ itemId: o.items[0].id, fulfilQuantity: 0 }] });
    expect(r.body.order).toMatchObject({ id: o.id, status: 'backorder', grandTotal: 15_800 });
    const c = await as(admin.token).patch(`/api/v1/admin/orders/${o.id}`, { status: 'cancelled', cancelReason: 'Stock not coming' });
    expect(c.body.order.status).toBe('cancelled');
    expect(await credit(dealer.id)).toBe(before + 15_800);

    const o2 = (await order(s.accessToken, 2)).body.order;
    await as(admin.token).patch(`/api/v1/admin/orders/${o2.id}`, { status: 'dispatched', dispatchDocket: 'LR-12345' });
    expect((await as(admin.token).post(`/api/v1/admin/orders/${o2.id}/split`, { items: [{ itemId: o2.items[0].id, fulfilQuantity: 1 }] })).status).toBe(409);
  });

  it('a split bill that was already part-paid moves the excess on to the back-order', async () => {
    const dealer = await createDealer({ creditLimit: 500_000 });
    const s = await loginByOtp(dealer.phone);
    const o = (await order(s.accessToken, 10)).body.order; // 79,000
    await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 60_000, mode: 'bank', reference: 'UTR-121212' });
    const r = await as(admin.token).post(`/api/v1/admin/orders/${o.id}/split`, { items: [{ itemId: o.items[0].id, fulfilQuantity: 5 }] });
    const l = await as(admin.token).get(`/api/v1/admin/dealers/${dealer.id}/ledger`);
    // 39,500 kept bill fully paid; 20,500 of the payment now sits on the 39,500 back-order.
    expect(l.body.openBills.map((b: { id: string; due: number }) => [b.id, b.due])).toEqual([[r.body.backorder.id, 19_000]]);
    expect(l.body.outstanding).toBe(19_000);
  });
});

describe('daily party credit notes', () => {
  async function scansFor(n: number) {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const s = await loginByOtp(dealer.phone);
    const { codes } = await createBatch(admin.token, product.id);
    for (const c of codes.slice(0, n)) {
      await as(s.accessToken).post('/api/v1/dealer/qr/redeem', { tokenOrSerial: c.encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: `d-${dealer.id}` });
    }
    return { dealer, session: s };
  }
  const yesterday = async (dealerId: string) => {
    await pool.query(`UPDATE qr_scans SET scanned_at = scanned_at - INTERVAL '1 day' WHERE dealer_id = $1`, [dealerId]);
    const r = await pool.query(
      `UPDATE dealer_credit_notes SET cn_date = cn_date - 1, reconciliation_month = to_char(cn_date - 1, 'YYYY-MM'),
         cn_number = 'CN-' || to_char(cn_date - 1, 'YYYYMMDD') || '-' || (SELECT code FROM dealers WHERE id = $1)
       WHERE dealer_id = $1 RETURNING id, cn_date::text AS date, cn_number`,
      [dealerId],
    );
    return r.rows[0] as { id: string; date: string; cn_number: string };
  };

  it('each day gets its own CN numbered by date', async () => {
    const { dealer } = await scansFor(2);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const cns = (await pool.query(`SELECT cn_number, cn_date::text AS d, valid_scans, total_coupon_cash_value FROM dealer_credit_notes WHERE dealer_id = $1`, [dealer.id])).rows;
    expect(cns).toEqual([{ cn_number: `CN-${today.replace(/-/g, '')}-${dealer.code}`, d: today, valid_scans: 2, total_coupon_cash_value: 300 }]);
    const list = await as(admin.token).get('/api/v1/admin/credit-notes').query({ from: today, to: today, search: dealer.code });
    expect(list.body.creditNotes).toEqual([expect.objectContaining({ date: today, periodKind: 'day', periodOpen: true, cnAmount: 300 })]);
  });

  it('auto mode posts finished days to the party ledger without approval, once only', async () => {
    const { dealer } = await scansFor(3);
    const cn = await yesterday(dealer.id);
    const before = await credit(dealer.id);
    const viewer = await createAdmin({ creditNotes: { view: true } });
    expect((await as(viewer.token).patch('/api/v1/admin/credit-notes/settings', { postingMode: 'auto' })).status).toBe(403);
    const set = await as(admin.token).patch('/api/v1/admin/credit-notes/settings', { postingMode: 'auto' });
    expect(set.body.settings.postingMode).toBe('auto');
    expect(await credit(dealer.id)).toBe(before + 450);
    const detail = await as(admin.token).get(`/api/v1/admin/credit-notes/${cn.id}`);
    expect(detail.body.creditNote).toMatchObject({ status: 'approved', approvedAmount: 450, autoPosted: true });
    await as(admin.token).get('/api/v1/admin/credit-notes'); // runs the auto-post again
    expect(await credit(dealer.id)).toBe(before + 450);
    // Today's CN keeps collecting until the day is over.
    const { dealer: d2 } = await scansFor(1);
    await as(admin.token).get('/api/v1/admin/credit-notes');
    expect((await pool.query(`SELECT status FROM dealer_credit_notes WHERE dealer_id = $1`, [d2.id])).rows[0].status).toBe('draft');
    await as(admin.token).patch('/api/v1/admin/credit-notes/settings', { postingMode: 'approval' });
  });

  it('bulk submit and approve post a day\'s CNs; the day sheet and Tally export filter by date', async () => {
    const a = await scansFor(1);
    const b = await scansFor(2);
    const ca = await yesterday(a.dealer.id);
    const cb = await yesterday(b.dealer.id);
    const maker = await createAdmin();
    const sub = await as(maker.token).post('/api/v1/admin/credit-notes/bulk-actions', { action: 'submit', ids: [ca.id, cb.id] });
    expect(sub.body).toEqual({ done: 2, failed: [] });
    const self = await as(maker.token).post('/api/v1/admin/credit-notes/bulk-actions', { action: 'approve', ids: [ca.id] });
    expect(self.body.failed[0].reason).toMatch(/Maker-checker/);
    const before = await credit(b.dealer.id);
    const ok = await as(admin.token).post('/api/v1/admin/credit-notes/bulk-actions', { action: 'approve', ids: [ca.id, cb.id] });
    expect(ok.body).toEqual({ done: 2, failed: [] });
    expect(await credit(b.dealer.id)).toBe(before + 300);

    const sheet = await as(admin.token).get('/api/v1/admin/credit-notes/export-sheet').query({ from: ca.date, to: ca.date });
    expect(sheet.status).toBe(200);
    expect(sheet.text).toContain(ca.cn_number);
    expect(sheet.text).toContain(cb.cn_number);
    expect(sheet.headers['content-disposition']).toContain(`${ca.date}_to_${ca.date}`);
    expect((await as(admin.token).get('/api/v1/admin/credit-notes/export-sheet')).status).toBe(400);
    const xml = await as(admin.token).post('/api/v1/admin/credit-notes/tally-export', { from: ca.date, to: ca.date });
    expect(xml.text).toContain(`<DATE>${ca.date.replace(/-/g, '')}</DATE>`);
    expect(xml.text).toContain(ca.cn_number);
  });

  it('only a real Super Admin can approve a CN they submitted, within their limit, and the audit log marks it', async () => {
    const bulk = (token: string, action: string, id: string) => as(token).post('/api/v1/admin/credit-notes/bulk-actions', { action, ids: [id] });
    const { dealer } = await scansFor(2);
    const cn = await yesterday(dealer.id);
    const before = await credit(dealer.id);

    // The role name alone (free text on the staff form) or a restricted region does not lift maker-checker.
    const { audit: _audit, ...notFull } = fullPermissions();
    const named = await createAdmin(notFull, { roleName: 'Super Admin' });
    const regional = await createAdmin(fullPermissions(), { roleName: 'Super Admin', region: 'North' });
    for (const who of [named, regional]) {
      expect((await bulk(who.token, 'submit', cn.id)).body).toEqual({ done: 1, failed: [] });
      expect((await bulk(who.token, 'approve', cn.id)).body.failed[0].reason).toMatch(/Maker-checker/);
      expect((await bulk(who.token, 'send_back', cn.id)).body.done).toBe(1);
    }

    const lowLimit = await createAdmin(fullPermissions(), { roleName: 'Super Admin', approvalLimit: 100 });
    await bulk(lowLimit.token, 'submit', cn.id);
    expect((await bulk(lowLimit.token, 'approve', cn.id)).body.failed[0].reason).toMatch(/approval limit/);
    await bulk(lowLimit.token, 'send_back', cn.id);

    const superAdmin = await createAdmin(fullPermissions(), { roleName: 'Super Admin' });
    await bulk(superAdmin.token, 'submit', cn.id);
    expect((await bulk(superAdmin.token, 'approve', cn.id)).body).toEqual({ done: 1, failed: [] });
    expect(await credit(dealer.id)).toBe(before + 300);
    const log = await pool.query(`SELECT metadata FROM audit_logs WHERE entity_id = $1 AND action = 'cn.approve'`, [cn.id]);
    expect(log.rows).toEqual([{ metadata: expect.objectContaining({ selfApproved: true, amount: 300 }) }]);
  });

  it('the dealer statement shows dues, credits this month and CNs awaiting posting', async () => {
    const { dealer, session } = await scansFor(2);
    await order(session.accessToken, 1);
    await as(admin.token).post(`/api/v1/admin/dealers/${dealer.id}/payments`, { amount: 2000, mode: 'bank', reference: 'UTR-909090' });
    const st = await as(session.accessToken).get('/api/v1/dealer/statement');
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ totalDue: 5900, onAccount: 0, thisMonth: { billed: 7900, paid: 2000, creditNotes: 0 },
      creditNotesAwaitingPosting: { n: 1, amount: 300 } });
    expect(st.body.openBills).toHaveLength(1);
    expect(st.body.entries.length).toBeGreaterThanOrEqual(2);
    const ledger = await as(session.accessToken).get('/api/v1/dealer/coupon-ledger');
    expect(ledger.body.creditNotes).toHaveLength(1);
  });
});
