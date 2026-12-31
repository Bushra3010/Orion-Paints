import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { api, bearer, createAdmin, loginByOtp } from './helpers.js';

const run = randomUUID().slice(0, 6);
let admin: Awaited<ReturnType<typeof createAdmin>>;
const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body: unknown = {}) => api().post(url).set(bearer(token)).send(body as object),
  put: (url: string, body: unknown = {}) => api().put(url).set(bearer(token)).send(body as object),
  patch: (url: string, body: unknown = {}) => api().patch(url).set(bearer(token)).send(body as object),
});
let n = 0;
const phone = () => `8${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const login = (email: string, password: string) => api().post('/api/v1/auth/admin/login').send({ email, password });

async function salesman(name: string, districts: string[]) {
  const meta = await as(admin.token).get('/api/v1/admin/staff/meta');
  const mail = `p7-${run}-${++n}@test.local`;
  const created = await as(admin.token).post('/api/v1/admin/staff', { name, email: mail, department: 'Salesman', region: 'All India', ...meta.body.templates.Salesman, districts });
  expect(created.status).toBe(201);
  const first = await login(mail, created.body.temporaryPassword);
  const password = `P7-${run}-${n}-pass`;
  await as(first.body.accessToken).post('/api/v1/admin/me/password', { currentPassword: created.body.temporaryPassword, newPassword: password });
  return { id: created.body.staff.id as string, token: (await login(mail, password)).body.accessToken as string };
}

async function dealer(district: string) {
  const res = await as(admin.token).post('/api/v1/admin/dealers', {
    code: `P7-${run}-${++n}`, name: `P7 Dealer ${n}`, contactPerson: 'Owner', phone: phone(), region: 'North', state: 'Rajasthan',
    city: 'Jaipur', district, creditLimit: 1_000_000,
  });
  expect({ s: res.status, b: res.body }).toMatchObject({ s: 201 });
  const tok = await loginByOtp(res.body.dealer.phone);
  return { id: res.body.dealer.id as string, token: tok.accessToken };
}

const family = (over: Record<string, unknown> = {}) => ({
  code: `C${run.replace(/[^A-Za-z0-9]/g, '')}${++n}`, name: `ColourPlus ${run} ${n}`, category: 'Interior Emulsion', baseApplicable: true,
  bases: ['White Base', 'Deep Base'],
  variants: [
    { base: 'White Base', size: 20, unit: 'LTR', mrp: 6000, dealerPrice: 5000 },
    { base: 'White Base', size: 900, unit: 'ml', mrp: 400, dealerPrice: 320 },
    { base: 'Deep Base', size: 4, unit: 'L', mrp: 1500, dealerPrice: 1200 },
  ],
  ...over,
});

let sA: Awaited<ReturnType<typeof salesman>>;
let sB: Awaited<ReturnType<typeof salesman>>;
let dA: Awaited<ReturnType<typeof dealer>>;
let dB: Awaited<ReturnType<typeof dealer>>;
let fam: { id: string; variants: { id: string; sku: string; base: string | null; packSize: string; unit: string; packVolume: number }[] };

beforeAll(async () => {
  admin = await createAdmin();
  sA = await salesman('Field A', [`P7 North ${run}`]);
  sB = await salesman('Field B', [`P7 South ${run}`]);
  dA = await dealer(`P7 North ${run}`);
  dB = await dealer(`P7 South ${run}`);
});
afterAll(() => pool.end());

describe('product → base → pack SKU configuration', () => {
  it('creates one SKU per base × pack, normalising units', async () => {
    const res = await as(admin.token).post('/api/v1/admin/products/families', family());
    expect({ s: res.status, b: res.body }).toMatchObject({ s: 201 });
    fam = res.body.family;
    expect(fam.variants).toHaveLength(3);
    const ml = fam.variants.find((v) => v.unit === 'ML')!;
    expect(ml).toMatchObject({ base: 'White Base', packSize: '900 ML' });
    expect(Number(ml.packVolume)).toBeCloseTo(0.9);
    expect(fam.variants.find((v) => v.packSize === '20 L')!.sku).toMatch(/-WB-20L$/);
  });

  it('MRP is optional: the dealer price alone is enough, but an MRP that is given cannot be below it', async () => {
    const post = (v: Record<string, unknown>) => as(admin.token).post('/api/v1/admin/products/families',
      family({ baseApplicable: false, bases: [], variants: [{ size: 1, unit: 'L', dealerPrice: 195, ...v }] }));
    const ok = await post({});
    expect({ s: ok.status, b: ok.body }).toMatchObject({ s: 201 });
    expect(ok.body.family.variants[0]).toMatchObject({ mrp: 0, dealerPrice: 195 });
    const low = await post({ mrp: 100 });
    expect(low.status).toBe(400);
    expect(low.body.error.message).toMatch(/above MRP/);
  });

  it('rejects packs outside the listed bases and bases on a no-base product', async () => {
    const bad = await as(admin.token).post('/api/v1/admin/products/families', family({ variants: [{ base: 'Pastel', size: 1, unit: 'L', mrp: 10, dealerPrice: 8 }] }));
    expect(bad.status).toBe(400);
    const noBase = await as(admin.token).post('/api/v1/admin/products/families', family({ baseApplicable: false, bases: [], variants: [{ base: 'X', size: 1, unit: 'L', mrp: 10, dealerPrice: 8 }] }));
    expect(noBase.status).toBe(400);
  });

  it('a powder or hardware product without bases skips the base step in the dealer catalogue', async () => {
    const res = await as(admin.token).post('/api/v1/admin/products/families', family({
      name: `Roller ${run}`, category: 'Hardware & Accessories', baseApplicable: false, bases: [],
      variants: [{ size: 1, unit: 'piece', mrp: 200, dealerPrice: 150 }, { size: 1, unit: 'box', mrp: 2000, dealerPrice: 1600 }, { size: 25, unit: 'kg', mrp: 900, dealerPrice: 700 }],
    }));
    expect(res.status).toBe(201);
    expect(res.body.family.variants.map((v: { unit: string }) => v.unit).sort()).toEqual(['BOX', 'Kg', 'PCS']);
    const cat = await as(dA.token).get('/api/v1/dealer/catalog');
    const roller = cat.body.families.find((f: { id: string }) => f.id === res.body.family.id);
    expect(roller).toMatchObject({ baseApplicable: false, bases: [] });
    const paint = cat.body.families.find((f: { id: string }) => f.id === fam.id);
    expect(paint).toMatchObject({ baseApplicable: true, bases: ['White Base', 'Deep Base'] });
  });

  it('editing keeps existing SKU codes and removes unticked unused packs', async () => {
    const body = family({ code: 'EDIT', name: `ColourPlus ${run} edited`, variants: [
      { base: 'White Base', size: 20, unit: 'L', mrp: 6100, dealerPrice: 5100 },
      { base: 'Deep Base', size: 4, unit: 'L', mrp: 1500, dealerPrice: 1250 },
      { base: 'Deep Base', size: 1, unit: 'L', mrp: 400, dealerPrice: 330 },
    ] });
    const res = await as(admin.token).put(`/api/v1/admin/products/families/${fam.id}`, body);
    expect({ s: res.status, b: res.body }).toMatchObject({ s: 200 });
    const skus = res.body.family.variants.map((v: { sku: string }) => v.sku);
    expect(skus).toContain(fam.variants.find((v) => v.packSize === '20 L')!.sku);
    expect(res.body.removed).toEqual([fam.variants.find((v) => v.unit === 'ML')!.sku]);
    expect(res.body.created).toHaveLength(1);
    fam = res.body.family;
  });
});

describe('orders: placed by, add-ons, delivery confirmation', () => {
  let orderId: string;
  const white20 = () => fam.variants.find((v) => v.packSize === '20 L')!.id;
  const deep4 = () => fam.variants.find((v) => v.packSize === '4 L')!.id;

  it('a salesman places an order for an assigned dealer only, and it says so', async () => {
    const ok = await as(sA.token).post('/api/v1/admin/orders', { dealerId: dA.id, items: [{ productId: white20(), quantity: 2 }], deliveryAddress: 'Shop 1, MI Road, Jaipur 302001' });
    expect({ s: ok.status, b: ok.body }).toMatchObject({ s: 201, b: { order: { placedByType: 'salesman', placedByName: 'Field A', grandTotal: 10200 } } });
    orderId = ok.body.order.id;
    const other = await as(sA.token).post('/api/v1/admin/orders', { dealerId: dB.id, items: [{ productId: white20(), quantity: 1 }], deliveryAddress: 'Somewhere far away 1234' });
    expect(other.status).toBe(404);
    const mine = await as(dA.token).get(`/api/v1/dealer/orders/${orderId}`);
    expect(mine.body.order.placedByType).toBe('salesman');
  });

  it('salesmen cannot change order status', async () => {
    const r = await as(sA.token).patch(`/api/v1/admin/orders/${orderId}`, { status: 'processing' });
    expect(r.status).toBe(403);
  });

  it('adds products to the same order, recording who added them, and grows the bill', async () => {
    const before = (await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [dA.id])).rows[0].credit_available;
    const byDealer = await as(dA.token).post(`/api/v1/dealer/orders/${orderId}/items`, { items: [{ productId: deep4(), quantity: 3 }] });
    expect(byDealer.status).toBe(404); // dealers cannot add to an existing order
    const bySalesman = await as(sA.token).post(`/api/v1/admin/orders/${orderId}/items`, { items: [{ productId: deep4(), quantity: 3 }] });
    expect({ s: bySalesman.status, b: bySalesman.body }).toMatchObject({ s: 201, b: { order: { grandTotal: 13950 } } });
    const priced = await as(sA.token).post(`/api/v1/admin/orders/${orderId}/items`, { items: [{ productId: deep4(), quantity: 1, unitPrice: 1 }] });
    expect(priced.status).toBe(403);
    const byAdmin = await as(admin.token).post(`/api/v1/admin/orders/${orderId}/items`, { items: [{ productId: deep4(), quantity: 1, unitPrice: 1000 }], note: 'Free sample swap' });
    expect(byAdmin.status).toBe(201);
    const o = byAdmin.body.order;
    expect(o.grandTotal).toBe(14950);
    expect(o.items.filter((i: { isAddition: boolean }) => i.isAddition).map((i: { addedByType: string }) => i.addedByType)).toEqual(['salesman', 'admin']);
    expect(o.events.map((e: { event: string }) => e.event)).toEqual(['placed', 'items_added', 'items_added']);
    const after = (await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [dA.id])).rows[0].credit_available;
    expect(Number(before) - Number(after)).toBe(4750);
  });

  it('dispatch does not deliver; the dealer confirms with an OTP', async () => {
    const early = await as(dA.token).post(`/api/v1/dealer/orders/${orderId}/delivery-otp`);
    expect(early.status).toBe(409);
    const d = await as(admin.token).patch(`/api/v1/admin/orders/${orderId}`, { status: 'dispatched', dispatchDocket: 'LR-777' });
    expect(d.body.order.status).toBe('dispatched');
    const late = await as(admin.token).post(`/api/v1/admin/orders/${orderId}/items`, { items: [{ productId: deep4(), quantity: 1 }] });
    expect(late.status).toBe(409);
    const noNote = await as(admin.token).patch(`/api/v1/admin/orders/${orderId}`, { status: 'delivered' });
    expect(noNote.status).toBe(400);

    const otp = await as(dA.token).post(`/api/v1/dealer/orders/${orderId}/delivery-otp`);
    expect(otp.status).toBe(200);
    const wrong = await as(dA.token).post(`/api/v1/dealer/orders/${orderId}/confirm-delivery`, { method: 'otp', otp: otp.body.devOtp === '000000' ? '111111' : '000000', receiverName: 'Ramesh' });
    expect(wrong.status).toBe(401);
    const other = await as(dB.token).post(`/api/v1/dealer/orders/${orderId}/confirm-delivery`, { method: 'otp', otp: otp.body.devOtp, receiverName: 'Ramesh' });
    expect(other.status).toBe(404);
    const ok = await as(dA.token).post(`/api/v1/dealer/orders/${orderId}/confirm-delivery`, { method: 'otp', otp: otp.body.devOtp, receiverName: 'Ramesh' });
    expect({ s: ok.status, b: ok.body }).toMatchObject({ s: 200, b: { order: { status: 'delivered', deliveryConfirmedVia: 'otp', deliveryConfirmedByType: 'dealer', deliveryReceiverName: 'Ramesh' } } });
  });

  it('or with a drawn signature; HQ can record a delivery only with a note', async () => {
    const o = await as(dA.token).post('/api/v1/dealer/orders', { items: [{ productId: white20(), quantity: 1 }], deliveryAddress: 'Shop 1, MI Road, Jaipur 302001' });
    await as(admin.token).patch(`/api/v1/admin/orders/${o.body.order.id}`, { status: 'dispatched', dispatchDocket: 'LR-778' });
    const sig = await as(dA.token).post(`/api/v1/dealer/orders/${o.body.order.id}/confirm-delivery`, { method: 'signature', signature: 'data:image/png;base64,iVBORw0KGgo=', receiverName: 'Store boy' });
    expect(sig.body.order).toMatchObject({ status: 'delivered', deliveryConfirmedVia: 'signature' });
    const view = await as(admin.token).get(`/api/v1/admin/orders/${o.body.order.id}`);
    expect(view.body.order.deliverySignature).toMatch(/^data:image\/png/);

    const o2 = await as(dA.token).post('/api/v1/dealer/orders', { items: [{ productId: white20(), quantity: 1 }], deliveryAddress: 'Shop 1, MI Road, Jaipur 302001' });
    await as(admin.token).patch(`/api/v1/admin/orders/${o2.body.order.id}`, { status: 'dispatched', dispatchDocket: 'LR-779' });
    const hq = await as(admin.token).patch(`/api/v1/admin/orders/${o2.body.order.id}`, { status: 'delivered', deliveryNote: 'Dealer confirmed on call' });
    expect(hq.body.order).toMatchObject({ status: 'delivered', deliveryConfirmedVia: 'hq', deliveryConfirmedByType: 'admin' });
  });

  it('bill notes hold the physical Tally bill / challan number', async () => {
    const put = await as(admin.token).put(`/api/v1/admin/dealers/${dA.id}/bills/${orderId}/note`, { note: 'Tally 2026-1187 / Challan 55102' });
    expect(put.status).toBe(200);
    const led = await as(admin.token).get(`/api/v1/admin/dealers/${dA.id}/ledger`);
    expect(led.body.openBills.find((b: { id: string }) => b.id === orderId).billNote).toBe('Tally 2026-1187 / Challan 55102');
    const wrongDealer = await as(admin.token).put(`/api/v1/admin/dealers/${dB.id}/bills/${orderId}/note`, { note: 'x' });
    expect(wrongDealer.status).toBe(404);
    const bySalesman = await as(sA.token).put(`/api/v1/admin/dealers/${dA.id}/bills/${orderId}/note`, { note: 'x' });
    expect(bySalesman.status).toBe(403);
  });
});

describe('salesman tasks', () => {
  let taskId: string;
  it('HQ assigns a task about the salesman\'s own dealer only', async () => {
    const bad = await as(admin.token).post('/api/v1/admin/tasks', { taskType: 'dealer_meeting', title: 'Meet dealer', assignedTo: sA.id, dealerId: dB.id });
    expect(bad.status).toBe(400);
    const ok = await as(admin.token).post('/api/v1/admin/tasks', { taskType: 'payment_collection', title: 'Collect ₹50,000', assignedTo: sA.id, dealerId: dA.id, dueDate: '2099-01-01', instructions: 'Cheque or UPI' });
    expect({ s: ok.status, b: ok.body }).toMatchObject({ s: 201, b: { task: { status: 'pending', assigneeName: 'Field A' } } });
    taskId = ok.body.task.id;
    const salesmanCreates = await as(sA.token).post('/api/v1/admin/tasks', { taskType: 'other', title: 'Self task', assignedTo: sA.id });
    expect(salesmanCreates.status).toBe(403);
  });

  it('the salesman sees only their tasks and posts updates; HQ is notified', async () => {
    const listA = await as(sA.token).get('/api/v1/admin/tasks?status=all');
    expect(listA.body.tasks.map((t: { id: string }) => t.id)).toContain(taskId);
    const listB = await as(sB.token).get('/api/v1/admin/tasks?status=all');
    expect(listB.body.tasks.map((t: { id: string }) => t.id)).not.toContain(taskId);
    expect((await as(sB.token).post(`/api/v1/admin/tasks/${taskId}/updates`, { status: 'completed', note: 'done' })).status).toBe(404);
    const up = await as(sA.token).post(`/api/v1/admin/tasks/${taskId}/updates`, { status: 'in_progress', note: 'Met owner, cheque promised Friday' });
    expect(up.body.task).toMatchObject({ status: 'in_progress', updateCount: 1 });
    const notes = await as(admin.token).get('/api/v1/admin/notifications');
    expect(notes.body.notifications[0].title).toContain('Field A');
    const mine = await as(sA.token).get('/api/v1/admin/notifications');
    expect(mine.body.notifications.some((x: { kind: string }) => x.kind === 'task_assigned')).toBe(true);
  });
});

describe('payment reminders (60-day credit)', () => {
  it('reminds overdue dealers and their salesman, opens a follow-up, and stops once paid', async () => {
    const d = await dealer(`P7 North ${run}`);
    const o = await as(d.token).post('/api/v1/dealer/orders', { items: [{ productId: fam.variants[0].id, quantity: 1 }], deliveryAddress: 'Shop 1, MI Road, Jaipur 302001' });
    expect(o.status).toBe(201);
    await pool.query(`UPDATE factory_orders SET created_at = NOW() - INTERVAL '70 days' WHERE id = $1`, [o.body.order.id]);

    const list = await as(sA.token).get('/api/v1/admin/payment-reminders?stage=overdue');
    const row = list.body.dealers.find((x: { dealerId: string }) => x.dealerId === d.id);
    expect(row).toMatchObject({ stage: 'overdue', maxOverdueDays: 10 });
    expect(list.body.dealers.every((x: { salesmanId: string }) => x.salesmanId === sA.id)).toBe(true);

    const run1 = await as(admin.token).post('/api/v1/admin/payment-reminders/run');
    expect(run1.body.ran).toBe(true);
    const dn = await as(d.token).get('/api/v1/dealer/notifications');
    expect(dn.body.notifications[0]).toMatchObject({ kind: 'payment_reminder', title: 'Payment overdue' });
    const task = await pool.query(`SELECT status FROM salesman_tasks WHERE dealer_id = $1 AND source = 'reminder'`, [d.id]);
    expect(task.rows[0].status).toBe('pending');
    const again = await as(admin.token).post('/api/v1/admin/payment-reminders/run');
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM payment_reminders WHERE dealer_id = $1 AND kind = 'auto'`, [d.id])).rows[0].n).toBe(1);
    expect(again.body.followUpsOpened).toBe(0);

    const manual = await as(sA.token).post('/api/v1/admin/payment-reminders/send', { dealerId: d.id });
    expect(manual.status).toBe(201);
    expect((await as(sB.token).post('/api/v1/admin/payment-reminders/send', { dealerId: d.id })).status).toBe(404);

    const pay = await as(admin.token).post(`/api/v1/admin/dealers/${d.id}/payments`, { amount: o.body.order.grandTotal, mode: 'bank', reference: 'UTR1' });
    expect({ s: pay.status, b: pay.body }).toMatchObject({ s: 201 });
    await as(admin.token).post('/api/v1/admin/payment-reminders/run');
    expect((await pool.query(`SELECT status FROM salesman_tasks WHERE dealer_id = $1 AND source = 'reminder'`, [d.id])).rows[0].status).toBe('completed');
    const after = await as(admin.token).get('/api/v1/admin/payment-reminders');
    expect(after.body.dealers.find((x: { dealerId: string }) => x.dealerId === d.id)).toBeUndefined();
  });
});
