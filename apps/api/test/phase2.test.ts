import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { csvCell } from '../src/lib/export.js';
import { addMonths, currentMonth } from '../src/lib/periods.js';
import { fullPermissions } from '../src/middleware/auth.js';
import { api, backdateToPreviousMonth, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string; sku: string }; // dealer price 7900, 20 L
const PREV = addMonths(currentMonth(), -1);

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(() => pool.end());

const order = (token: string, items: { productId: string; quantity: number }[]) =>
  api().post('/api/v1/dealer/orders').set(bearer(token)).send({ items, deliveryAddress: 'Plot 12, MI Road, Jaipur 302001' });
const setOrder = (id: string, body: Record<string, unknown>, token = admin.token) =>
  api().patch(`/api/v1/admin/orders/${id}`).set(bearer(token)).send(body);
const credit = async (dealerId: string) => (await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [dealerId])).rows[0].credit_available;

describe('factory orders', () => {
  it('prices at dealer price only (no GST or freight) and reserves credit', async () => {
    const dealer = await createDealer({ creditLimit: 500_000 });
    const s = await loginByOtp(dealer.phone);
    const quote = await api().post('/api/v1/dealer/orders/quote').set(bearer(s.accessToken)).send({ items: [{ productId: product.id, quantity: 5 }] });
    expect(quote.body).toMatchObject({ subtotal: 39_500, taxGst: 0, freight: 0, grandTotal: 39_500, withinCredit: true });

    const res = await order(s.accessToken, [{ productId: product.id, quantity: 5 }]);
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ status: 'submitted', subtotal: 39_500, taxGst: 0, freight: 0, grandTotal: 39_500, paymentTerms: 'Net 30' });
    expect(res.body.order.orderNumber).toMatch(/^ORD-\d{4}-\d+$/);
    expect(res.body.order.items[0]).toMatchObject({ quantity: 5, unitPrice: 7900, lineTotal: 39_500 });
    expect(await credit(dealer.id)).toBe(500_000 - 39_500);

    const big = await order(s.accessToken, [{ productId: product.id, quantity: 13 }]);
    expect(big.body.order).toMatchObject({ subtotal: 102_700, freight: 0, grandTotal: 102_700 });
  });

  it('refuses an order above available credit and writes nothing', async () => {
    const dealer = await createDealer({ creditLimit: 50_000 });
    const s = await loginByOtp(dealer.phone);
    const res = await order(s.accessToken, [{ productId: product.id, quantity: 7 }]);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'credit_limit_exceeded', details: { creditAvailable: 50_000, grandTotal: 55_300 } });
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM factory_orders WHERE dealer_id = $1`, [dealer.id])).rows[0].n).toBe(0);
    expect(await credit(dealer.id)).toBe(50_000);
  });

  it('concurrent orders cannot overspend the credit limit', async () => {
    const dealer = await createDealer({ creditLimit: 100_000 });
    const s = await loginByOtp(dealer.phone);
    const results = await Promise.all(Array.from({ length: 5 }, () => order(s.accessToken, [{ productId: product.id, quantity: 5 }])));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2); // 2 × 39,500 fits in 1,00,000; a third does not
    expect(results.filter((r) => r.status === 422)).toHaveLength(3);
    expect(await credit(dealer.id)).toBe(100_000 - 2 * 39_500);
  });

  it('runs the dispatch lifecycle with docket, blocks going backwards, and cancelling releases credit', async () => {
    const dealer = await createDealer();
    const s = await loginByOtp(dealer.phone);
    const a = (await order(s.accessToken, [{ productId: product.id, quantity: 1 }])).body.order;
    const b = (await order(s.accessToken, [{ productId: product.id, quantity: 1 }])).body.order;
    const before = await credit(dealer.id);

    expect((await setOrder(a.id, { status: 'processing' })).body.order.status).toBe('processing');
    expect((await setOrder(a.id, { status: 'dispatched' })).status).toBe(400); // docket required
    const dispatched = await setOrder(a.id, { status: 'dispatched', dispatchDocket: 'LR-778812', carrier: 'VRL Logistics' });
    expect(dispatched.body.order).toMatchObject({ status: 'dispatched', dispatchDocket: 'LR-778812', carrier: 'VRL Logistics' });
    expect((await setOrder(a.id, { status: 'processing' })).status).toBe(409);
    expect((await setOrder(a.id, { status: 'cancelled', cancelReason: 'Changed mind' })).status).toBe(409);
    // Delivery is the dealer's confirmation; HQ recording it for them must say how it was confirmed.
    expect((await setOrder(a.id, { status: 'delivered' })).status).toBe(400);
    expect((await setOrder(a.id, { status: 'delivered', deliveryNote: 'Dealer confirmed on call' })).body.order.deliveredAt).toBeTruthy();

    expect((await setOrder(b.id, { status: 'cancelled' })).status).toBe(400); // reason required
    const cancelled = await setOrder(b.id, { status: 'cancelled', cancelReason: 'Duplicate order' });
    expect(cancelled.body.order.status).toBe('cancelled');
    expect(await credit(dealer.id)).toBe(before + b.grandTotal);

    const ledger = await api().get(`/api/v1/admin/dealers/${dealer.id}/ledger`).set(bearer(admin.token));
    expect(ledger.body.entries.map((e: { type: string }) => e.type)).toEqual(['order_cancel', 'order', 'order']);
    expect(ledger.body.outstanding).toBe(a.grandTotal);
  });

  it('cancelling needs orders.approve; viewers cannot change status', async () => {
    const dealer = await createDealer();
    const s = await loginByOtp(dealer.phone);
    const o = (await order(s.accessToken, [{ productId: product.id, quantity: 1 }])).body.order;
    const editor = await createAdmin({ orders: { view: true, edit: true } });
    expect((await setOrder(o.id, { status: 'cancelled', cancelReason: 'test' }, editor.token)).status).toBe(403);
    const viewer = await createAdmin({ orders: { view: true } });
    expect((await setOrder(o.id, { status: 'processing' }, viewer.token)).status).toBe(403);
  });

  it('repeat order copies lines at current prices; held dealers and inactive SKUs are refused', async () => {
    const dealer = await createDealer();
    const s = await loginByOtp(dealer.phone);
    const p2 = await createProduct(admin.token);
    const first = (await order(s.accessToken, [{ productId: p2.id, quantity: 2 }])).body.order;
    await api().patch(`/api/v1/admin/products/${p2.id}`).set(bearer(admin.token)).send({ dealerPrice: 8000 });
    const again = await api().post(`/api/v1/dealer/orders/${first.id}/repeat`).set(bearer(s.accessToken));
    expect(again.status).toBe(201);
    expect(again.body.order).toMatchObject({ subtotal: 16_000, repeatOf: first.id });

    await api().patch(`/api/v1/admin/products/${p2.id}`).set(bearer(admin.token)).send({ active: false });
    expect((await order(s.accessToken, [{ productId: p2.id, quantity: 1 }])).body.error.code).toBe('product_inactive');

    await pool.query(`UPDATE dealers SET status = 'hold' WHERE id = $1`, [dealer.id]);
    expect((await order(s.accessToken, [{ productId: product.id, quantity: 1 }])).body.error.code).toBe('dealer_on_hold');
  });

  it('payments and credit-limit changes re-derive available credit from the ledger', async () => {
    const dealer = await createDealer({ creditLimit: 200_000 });
    const s = await loginByOtp(dealer.phone);
    await order(s.accessToken, [{ productId: product.id, quantity: 5 }]); // 39,500
    const pay = await api().post(`/api/v1/admin/dealers/${dealer.id}/payments`).set(bearer(admin.token)).send({ amount: 20_000, reference: 'NEFT-UTR-0091' });
    expect(pay.body.creditAvailable).toBe(200_000 - 39_500 + 20_000);
    await api().patch(`/api/v1/admin/dealers/${dealer.id}`).set(bearer(admin.token)).send({ creditLimit: 300_000 });
    expect(await credit(dealer.id)).toBe(300_000 - 19_500);
  });
});

describe('dealers and Maal Khapat', () => {
  it('creates, validates and soft-deletes dealers', async () => {
    const painterDealer = await createDealer();
    const painter = await createPainter(painterDealer.id);
    const base = { code: `NEW-${Date.now()}`, name: 'Ganpati Paints, Kota', contactPerson: 'Vijay', region: 'North', state: 'Rajasthan', city: 'Kota', creditLimit: 250_000 };
    expect((await api().post('/api/v1/admin/dealers').set(bearer(admin.token)).send({ ...base, phone: painter.phone })).status).toBe(409);
    const created = await api().post('/api/v1/admin/dealers').set(bearer(admin.token)).send({ ...base, phone: '+91 99887 76655' });
    expect(created.status).toBe(201);
    expect(created.body.dealer).toMatchObject({ phone: '9988776655', creditLimit: 250_000, creditAvailable: 250_000, status: 'active' });

    const id = created.body.dealer.id;
    await api().patch(`/api/v1/admin/dealers/${id}/status`).set(bearer(admin.token)).send({ status: 'archived' });
    const list = await api().get('/api/v1/admin/dealers').query({ search: 'Ganpati' }).set(bearer(admin.token));
    expect(list.body.dealers).toHaveLength(0);
    const archived = await api().get('/api/v1/admin/dealers').query({ search: 'Ganpati', status: 'archived' }).set(bearer(admin.token));
    expect(archived.body.dealers).toHaveLength(1);
    expect((await api().post('/api/v1/auth/otp/send').send({ phone: '9988776655' })).status).toBe(404); // archived cannot log in
  });

  it('reports dispatched litres per dealer and flags territory product gaps', async () => {
    const putty = (await api().post('/api/v1/admin/products').set(bearer(admin.token)).send({
      sku: `PTY${Date.now() % 100000}`, name: 'Test Putty', category: 'Other', packSize: '40 Kg', unit: 'Kg', packVolumeLitres: 40,
      mrp: 1250, dealerPrice: 990, defaultCashValue: 20, defaultPointsValue: 40,
    })).body.product;
    const [a, b, c] = await Promise.all([createDealer({ region: 'Central' }), createDealer({ region: 'Central' }), createDealer({ region: 'Central' })]);
    const deliver = async (dealer: { phone: string }, items: { productId: string; quantity: number }[]) => {
      const s = await loginByOtp(dealer.phone);
      const o = (await order(s.accessToken, items)).body.order;
      await setOrder(o.id, { status: 'dispatched', dispatchDocket: 'LR-1' });
      await setOrder(o.id, { status: 'delivered', deliveryNote: 'Dealer confirmed on call' });
      return s;
    };
    await deliver(a, [{ productId: product.id, quantity: 3 }, { productId: putty.id, quantity: 10 }]);
    await deliver(b, [{ productId: product.id, quantity: 2 }]);
    const sc = await loginByOtp(c.phone);
    await order(sc.accessToken, [{ productId: product.id, quantity: 50 }]); // submitted only: not "moved" yet

    const res = await api().get('/api/v1/admin/dealers').query({ region: 'Central', timeframe: 'monthly' }).set(bearer(admin.token));
    const row = (id: string) => res.body.dealers.find((d: { id: string }) => d.id === id);
    expect(row(a.id).consumption).toMatchObject({ litres: 60, kg: 400, turnover: 3 * 7900 + 10 * 990 });
    expect(row(c.id).consumption.litres).toBe(0);
    // c has bought nothing that moved; the emulsion SKU is bought by 2 of its 2 regional peers → gap.
    expect(row(c.id).topProductGaps.map((g: { sku: string }) => g.sku)).toContain(product.sku);
    // b lacks the putty that 1 of its 2 peers (50%) buys → gap at the 40% threshold.
    expect(row(b.id).topProductGaps.map((g: { sku: string }) => g.sku)).toContain(putty.sku);
    expect(row(a.id).productGapCount).toBe(0);

    const yearly = await api().get('/api/v1/admin/dealers').query({ region: 'Central', timeframe: 'yearly' }).set(bearer(admin.token));
    expect(yearly.body.period.label).toMatch(/^FY \d{4}-\d{2} to /);

    const detail = await api().get(`/api/v1/admin/dealers/${a.id}/consumption`).set(bearer(admin.token));
    const lux = detail.body.skus.find((x: { id: string }) => x.id === product.id);
    expect(lux.monthly.purchased).toMatchObject({ volume: 60, packs: 3, turnover: 23_700 });
    expect(lux.yearly.purchased.volume).toBeGreaterThanOrEqual(60);
  });
});

describe('daily party credit notes', () => {
  async function dealerWithScans(n: number, name?: string) {
    const dealer = await createDealer({ name });
    const painter = await createPainter(dealer.id);
    const s = await loginByOtp(dealer.phone);
    const { codes } = await createBatch(admin.token, product.id);
    for (const c of codes.slice(0, n)) {
      await api().post('/api/v1/dealer/qr/redeem').set(bearer(s.accessToken))
        .send({ tokenOrSerial: c.encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: `dev-${dealer.id}` });
    }
    // One duplicate attempt so the CN carries a rejected scan too.
    await api().post('/api/v1/dealer/qr/redeem').set(bearer(s.accessToken))
      .send({ tokenOrSerial: codes[0].encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: `dev-${dealer.id}` });
    const cn = (await pool.query(`SELECT id FROM dealer_credit_notes WHERE dealer_id = $1`, [dealer.id])).rows[0];
    return { dealer, cnId: cn.id as string, session: s };
  }
  const act = (id: string, action: string, token: string, reason?: string) =>
    api().post(`/api/v1/admin/credit-notes/${id}/actions`).set(bearer(token)).send({ action, ...(reason ? { reason } : {}) });

  it('today\'s CN cannot be submitted while the day is still open', async () => {
    const { cnId } = await dealerWithScans(2);
    const res = await act(cnId, 'submit', admin.token);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/still open/);
  });

  it('runs maker-checker approval with limits, posts to the party ledger on approval, and exports once to Tally', async () => {
    const { dealer, cnId } = await dealerWithScans(4);
    await backdateToPreviousMonth(dealer.id, PREV);

    const detail = await api().get(`/api/v1/admin/credit-notes/${cnId}`).set(bearer(admin.token));
    expect(detail.body.creditNote).toMatchObject({ month: PREV, totalScans: 5, validScans: 4, rejectedScans: 1, totalCash: 600, cnAmount: 600 });
    const scans = await api().get(`/api/v1/admin/credit-notes/${cnId}/scans`).set(bearer(admin.token));
    expect(scans.body.scans).toHaveLength(5);

    const adj = await api().patch(`/api/v1/admin/credit-notes/${cnId}/adjustment`).set(bearer(admin.token)).send({ adjustments: -150, reason: 'One bucket returned damaged' });
    expect(adj.body.creditNote.cnAmount).toBe(450);

    const maker = await createAdmin({ creditNotes: { view: true, edit: true } });
    expect((await act(cnId, 'submit', maker.token)).body.creditNote.status).toBe('under_verification');
    expect((await act(cnId, 'approve', maker.token)).status).toBe(403); // maker has no approve permission

    const makerChecker = await createAdmin(fullPermissions());
    await act(cnId, 'send_back', makerChecker.token);
    await act(cnId, 'submit', makerChecker.token);
    const self = await act(cnId, 'approve', makerChecker.token);
    expect(self.status).toBe(409);
    expect(self.body.error.message).toMatch(/Maker-checker/);

    const lowLimit = await createAdmin({ creditNotes: { view: true, approve: true } }, { approvalLimit: 400 });
    const tooBig = await act(cnId, 'approve', lowLimit.token);
    expect(tooBig.status).toBe(409);
    expect(tooBig.body.error.message).toMatch(/approval limit/);

    const checker = await createAdmin({ creditNotes: { view: true, approve: true, export: true } }, { approvalLimit: 50_000 });
    const creditBefore = await credit(dealer.id);
    const approved = await api().patch(`/api/v1/admin/credit-notes/${cnId}/approve`).set(bearer(checker.token));
    expect(approved.body.creditNote).toMatchObject({ status: 'approved', approvedAmount: 450 });
    expect(approved.body.creditNote.postedAt).toBeTruthy();
    expect(await credit(dealer.id)).toBe(creditBefore + 450); // posted on the party ledger straight away
    expect((await act(cnId, 'dispute', admin.token, 'Too late')).status).toBe(409); // posted CNs are corrected by adjustment
    expect((await api().patch(`/api/v1/admin/credit-notes/${cnId}/adjustment`).set(bearer(admin.token)).send({ adjustments: 0, reason: 'try' })).status).toBe(409);

    const xml = await api().post('/api/v1/admin/credit-notes/tally-export').set(bearer(checker.token)).send({ month: PREV });
    expect(xml.status).toBe(200);
    expect(xml.text).toContain('<VOUCHER VCHTYPE="Credit Note"');
    expect(xml.text).toContain('<AMOUNT>450.00</AMOUNT>');
    expect(xml.text).toContain('<AMOUNT>-450.00</AMOUNT>');
    expect((await api().get(`/api/v1/admin/credit-notes/${cnId}`).set(bearer(admin.token))).body.creditNote.status).toBe('exported_to_tally');
    // Re-export finds nothing new for that CN.
    const again = await api().post('/api/v1/admin/credit-notes/tally-export').set(bearer(checker.token)).send({ month: PREV });
    expect(again.status === 409 || !again.text.includes(detail.body.creditNote.cnNumber)).toBe(true);

    expect((await act(cnId, 'issue', checker.token)).body.creditNote.status).toBe('cn_issued');
    expect(await credit(dealer.id)).toBe(creditBefore + 450); // not posted a second time
    expect((await act(cnId, 'issue', checker.token)).status).toBe(409);
    await act(cnId, 'reconcile', admin.token);
    expect((await act(cnId, 'close', admin.token)).body.creditNote.status).toBe('closed');
  });

  it('a dispute needs a reason and clears any approval', async () => {
    const { dealer, cnId } = await dealerWithScans(1);
    await backdateToPreviousMonth(dealer.id, PREV);
    const maker = await createAdmin();
    await act(cnId, 'submit', maker.token);
    expect((await act(cnId, 'dispute', admin.token)).status).toBe(400);
    const d = await act(cnId, 'dispute', admin.token, 'Dealer claims 2 more scans');
    expect(d.body.creditNote).toMatchObject({ status: 'disputed', approvedAmount: 0, disputeReason: 'Dealer claims 2 more scans' });
    expect((await act(cnId, 'submit', maker.token)).body.creditNote.status).toBe('under_verification');
  });

  it('ACCEPTANCE: the month CSV sheet balances with the Tally XML export', async () => {
    const x = await dealerWithScans(3, 'Sharma "Rang" Mahal, Ajmer');
    const y = await dealerWithScans(2, '=Kumar Paints & Sons');
    for (const d of [x, y]) {
      await backdateToPreviousMonth(d.dealer.id, PREV);
      const maker = await createAdmin();
      await act(d.cnId, 'submit', maker.token);
      await act(d.cnId, 'approve', admin.token);
    }
    const xml = (await api().post('/api/v1/admin/credit-notes/tally-export').set(bearer(admin.token)).send({ month: PREV })).text;
    const vouchers = [...xml.matchAll(/<VOUCHER [\s\S]*?<VOUCHERNUMBER>(.*?)<\/VOUCHERNUMBER>[\s\S]*?<\/VOUCHER>/g)].map((m) => {
      const amounts = [...m[0].matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((a) => Math.round(Number(a[1]) * 100));
      expect(amounts[0] + amounts[1]).toBe(0); // each voucher balances
      return { cn: m[1], paise: amounts[0] };
    });
    expect(xml).toContain('Sharma &quot;Rang&quot; Mahal, Ajmer');
    expect(xml).toContain('=Kumar Paints &amp; Sons');

    const sheet = await api().get('/api/v1/admin/credit-notes/export-sheet').query({ month: PREV }).set(bearer(admin.token));
    expect(sheet.headers['content-type']).toMatch(/text\/csv/);
    const parse = (line: string) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')).slice(0, -1);
    const rows = sheet.text.replace(/^﻿/, '').trim().split('\r\n').map(parse);
    const header = rows[1];
    const col = (n: string) => header.indexOf(n);
    const byCn = new Map(rows.slice(2).filter((r) => r[col('CN Number')]?.startsWith('CN-')).map((r) => [r[col('CN Number')], r]));
    for (const v of vouchers) {
      const r = byCn.get(v.cn)!;
      expect(Math.round(Number(r[col('CN Amount (INR)')]) * 100)).toBe(v.paise);
      expect(r[col('Posting Status')]).toBe('exported_to_tally');
    }
    expect(vouchers.map((v) => v.paise).sort((p, q) => p - q)).toEqual([30_000, 45_000]);
    // Formula-looking party names are neutralised in the CSV.
    expect(sheet.text).toContain("'=Kumar Paints & Sons");
    const approvedTotal = rows.find((r) => r[0].startsWith('TOTAL APPROVED'))!;
    const approvedSum = [...byCn.values()].filter((r) => ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'].includes(r[col('Posting Status')]))
      .reduce((a, r) => a + Math.round(Number(r[col('CN Amount (INR)')]) * 100), 0);
    expect(Math.round(Number(approvedTotal[col('CN Amount (INR)')]) * 100)).toBe(approvedSum);
  });

  it('dealer coupon ledger shows the month scans and CN status', async () => {
    const { session } = await dealerWithScans(2);
    const res = await api().get('/api/v1/dealer/coupon-ledger').set(bearer(session.accessToken));
    expect(res.body.totals).toMatchObject({ validScans: 2, totalCashPaid: 300, cnEligibleAmount: 300, cnApprovedAmount: null, cnStatus: 'draft' });
    expect(res.body.scans).toHaveLength(3);
  });

  it('CSV cells are quoted and formula-safe', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell(-150)).toBe('-150');
    expect(csvCell('-150.00')).toBe('-150.00');
    expect(csvCell('-1+2')).toBe("'-1+2");
  });
});
