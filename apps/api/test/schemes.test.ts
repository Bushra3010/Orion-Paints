import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { api, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string; sku: string };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token); // 20 L pack, 300 points, ₹150 cash per coupon
});
afterAll(() => pool.end());

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body?: object) => api().post(url).set(bearer(token)).send(body),
  patch: (url: string, body?: object) => api().patch(url).set(bearer(token)).send(body),
  del: (url: string) => api().delete(url).set(bearer(token)),
});

const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let seq = 0;
async function draft(over: Record<string, unknown> = {}) {
  const r = await as(admin.token).post('/api/v1/admin/schemes', {
    title: `Goa Trip ${++seq} ${Math.random().toString(36).slice(2, 6)}`, description: 'Top painters travel to Goa', rewardType: 'trip',
    rewardDescription: '3N/4D Goa trip', targetMetric: 'litres', targetValue: 50, eligibleRegions: null, minKycVerified: false,
    startDate: todayIst(), endDate: addDays(todayIst(), 30), ...over,
  });
  expect(r.status).toBe(201);
  return r.body.scheme as { id: string; status: string; state: string; title: string; products?: { id: string }[] };
}
const publish = async (id: string) => {
  const r = await as(admin.token).post(`/api/v1/admin/schemes/${id}/publish`);
  expect(r.status).toBe(200);
  return r.body;
};
const approval = async (schemeId: string, dealerId: string) =>
  (await pool.query(`SELECT status, note FROM scheme_dealer_approvals WHERE scheme_id = $1 AND dealer_id = $2`, [schemeId, dealerId])).rows[0] as
    { status: string; note: string | null } | undefined;

async function dealerWithPainter(over: { region?: string; kyc?: string } = {}) {
  const dealer = await createDealer({ region: over.region ?? 'North' });
  const painter = await createPainter(dealer.id, { kyc: over.kyc ?? 'verified' });
  const [d, p] = await Promise.all([loginByOtp(dealer.phone), loginByOtp(painter.phone)]);
  return { dealer, painter, dealerToken: d.accessToken, painterToken: p.accessToken };
}
const painterSees = async (token: string, schemeId: string) =>
  ((await as(token).get('/api/v1/painter/schemes')).body.schemes as { id: string }[]).some((s) => s.id === schemeId);

describe('scheme publishing and dealer approval', () => {
  it('publish creates a pending approval for every eligible active dealer only', async () => {
    const north = await createDealer({ region: 'North' });
    const south = await createDealer({ region: 'South' });
    const held = await createDealer({ region: 'North' });
    await pool.query(`UPDATE dealers SET status = 'hold' WHERE id = $1`, [held.id]);

    const s = await draft({ eligibleRegions: ['North'] });
    expect(s).toMatchObject({ status: 'draft', state: 'draft' });
    expect(await approval(s.id, north.id)).toBeUndefined();

    const res = await publish(s.id);
    expect(res.scheme).toMatchObject({ status: 'published', state: 'active' });
    expect(res.dealersNotified).toBeGreaterThanOrEqual(1);
    expect(await approval(s.id, north.id)).toMatchObject({ status: 'pending' });
    expect(await approval(s.id, south.id)).toBeUndefined();
    expect(await approval(s.id, held.id)).toBeUndefined();

    // A dealer added after publishing gets its pending row lazily, the next time schemes are read.
    const late = await createDealer({ region: 'North' });
    const session = await loginByOtp(late.phone);
    const list = await as(session.accessToken).get('/api/v1/dealer/schemes');
    expect(list.status).toBe(200);
    expect(list.body.pending.map((x: { id: string }) => x.id)).toContain(s.id);
    expect(list.body.pendingCount).toBeGreaterThanOrEqual(1);

    // Publishing twice is refused.
    expect((await as(admin.token).post(`/api/v1/admin/schemes/${s.id}/publish`)).status).toBe(409);
  });

  it('draft schemes are invisible to dealers and painters', async () => {
    const { dealerToken, painterToken } = await dealerWithPainter();
    const s = await draft();
    const dl = await as(dealerToken).get('/api/v1/dealer/schemes');
    expect([...dl.body.pending, ...dl.body.decided].map((x: { id: string }) => x.id)).not.toContain(s.id);
    expect((await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`)).status).toBe(404);
    expect(await painterSees(painterToken, s.id)).toBe(false);
    expect((await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`)).status).toBe(404);
  });

  it('painters see a scheme only after their dealer approves; declining hides it again', async () => {
    const { dealer, dealerToken, painterToken } = await dealerWithPainter();
    const other = await dealerWithPainter(); // a different dealer who never approves
    const s = await draft();
    await publish(s.id);

    expect(await painterSees(painterToken, s.id)).toBe(false);
    expect((await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`)).status).toBe(404);

    const ok = await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`, { note: 'Will promote at the counter' });
    expect(ok.status).toBe(200);
    expect(ok.body.scheme).toMatchObject({ id: s.id, decision: 'approved', note: 'Will promote at the counter' });
    expect(await approval(s.id, dealer.id)).toMatchObject({ status: 'approved' });

    expect(await painterSees(painterToken, s.id)).toBe(true);
    expect(await painterSees(other.painterToken, s.id)).toBe(false);

    const joined = await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`);
    expect(joined.status).toBe(200);
    expect(joined.body.scheme).toMatchObject({ joined: true, canJoin: false });
    // Joining again is harmless.
    expect((await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`)).status).toBe(200);

    const dl = await as(dealerToken).get('/api/v1/dealer/schemes');
    expect(dl.body.decided.find((x: { id: string }) => x.id === s.id)).toMatchObject({ decision: 'approved', paintersJoined: 1 });

    const no = await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/decline`, { note: 'Not for my area' });
    expect(no.status).toBe(200);
    expect(await approval(s.id, dealer.id)).toMatchObject({ status: 'declined', note: 'Not for my area' });
    expect(await painterSees(painterToken, s.id)).toBe(false);
  });

  it('a declined scheme never reaches the painters', async () => {
    const { dealerToken, painterToken } = await dealerWithPainter();
    const s = await draft();
    await publish(s.id);
    expect((await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/decline`)).status).toBe(200);
    expect(await painterSees(painterToken, s.id)).toBe(false);
    const dl = await as(dealerToken).get('/api/v1/dealer/schemes');
    expect(dl.body.pending.map((x: { id: string }) => x.id)).not.toContain(s.id);
    expect(dl.body.decided.find((x: { id: string }) => x.id === s.id)).toMatchObject({ decision: 'declined' });
  });

  it('KYC-only schemes block unverified painters from joining', async () => {
    const { dealerToken, painterToken } = await dealerWithPainter({ kyc: 'pending' });
    const s = await draft({ minKycVerified: true });
    await publish(s.id);
    await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`);
    const view = (await as(painterToken).get(`/api/v1/painter/schemes/${s.id}`)).body.scheme;
    expect(view).toMatchObject({ canJoin: false, joined: false });
    expect(view.blockers[0].code).toBe('kyc_not_verified');
    const r = await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('kyc_not_verified');
  });
});

describe('scheme progress', () => {
  it('counts only valid scans inside the scheme window, in litres or points', async () => {
    const { dealer, painter, dealerToken, painterToken } = await dealerWithPainter();
    const { codes } = await createBatch(admin.token, product.id);
    const redeem = (i: number) => api().post('/api/v1/dealer/qr/redeem').set(bearer(dealerToken))
      .send({ tokenOrSerial: codes[i].encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: 'counter-1' });

    // One scan before the window opens (moved to 3 days ago), then two inside it.
    expect((await redeem(0)).status).toBe(200);
    await pool.query(`UPDATE qr_scans SET scanned_at = NOW() - interval '3 days' WHERE painter_id = $1`, [painter.id]);
    expect((await redeem(1)).status).toBe(200);
    expect((await redeem(2)).status).toBe(200);
    // A rejected scan never counts.
    expect((await redeem(2)).status).toBe(409);

    const litres = await draft({ targetMetric: 'litres', targetValue: 50 });
    const points = await draft({ targetMetric: 'points', targetValue: 600 });
    for (const s of [litres, points]) {
      await publish(s.id);
      expect((await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`)).status).toBe(200);
    }
    expect((await as(painterToken).post(`/api/v1/painter/schemes/${litres.id}/join`)).status).toBe(200);

    const list = (await as(painterToken).get('/api/v1/painter/schemes')).body.schemes as { id: string; progress: Record<string, unknown> }[];
    expect(list.find((s) => s.id === litres.id)!.progress).toMatchObject({ value: 40, target: 50, percent: 80, achieved: false, remaining: 10, unit: 'L' });
    expect(list.find((s) => s.id === points.id)!.progress).toMatchObject({ value: 600, target: 600, percent: 100, achieved: true, unit: 'Pts' });

    // A third scan reaches the litres target.
    expect((await redeem(3)).status).toBe(200);
    const after = (await as(painterToken).get(`/api/v1/painter/schemes/${litres.id}`)).body.scheme;
    expect(after.progress).toMatchObject({ value: 60, percent: 100, achieved: true });

    // HQ detail: dealer approval and participant progress; list stats count the achiever.
    const detail = await as(admin.token).get(`/api/v1/admin/schemes/${litres.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.dealers.find((d: { dealerId: string }) => d.dealerId === dealer.id)).toMatchObject({ status: 'approved', joined: 1, painters: 1 });
    expect(detail.body.participants).toHaveLength(1);
    expect(detail.body.participants[0]).toMatchObject({ painterId: painter.id, progress: { value: 60, achieved: true } });
    expect(detail.body.stats).toMatchObject({ participants: 1, achievers: 1 });
    const adminList = await as(admin.token).get('/api/v1/admin/schemes').query({ view: 'active' });
    expect(adminList.body.schemes.find((s: { id: string }) => s.id === litres.id)).toMatchObject({ participants: 1, achievers: 1 });

    const csv = await as(admin.token).get(`/api/v1/admin/schemes/${litres.id}/export`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(painter.phone);
    expect(csv.text).toContain('Yes');
  });
});

describe('scheme products and the counter YES/NO', () => {
  type Running = { id: string; title: string }[];
  async function setup() {
    const ctx = await dealerWithPainter();
    const [a, b] = [await createProduct(admin.token), await createProduct(admin.token)];
    const [ba, bb] = [await createBatch(admin.token, a.id), await createBatch(admin.token, b.id)];
    let ia = 0;
    let ib = 0;
    const code = (which: 'a' | 'b') => (which === 'a' ? ba.codes[ia++] : bb.codes[ib++]).encrypted_token;
    const validate = (token: string) => as(ctx.dealerToken).post('/api/v1/dealer/qr/validate', { tokenOrSerial: token, painterId: ctx.painter.id });
    const redeem = (token: string, extra: Record<string, unknown> = {}) => as(ctx.dealerToken).post('/api/v1/dealer/qr/redeem',
      { tokenOrSerial: token, painterId: ctx.painter.id, cashConfirmedPaid: true, deviceId: 'counter-sp', ...extra });
    const live = async (over: Record<string, unknown>, join = true) => {
      const s = await draft(over);
      await publish(s.id);
      expect((await as(ctx.dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`)).status).toBe(200);
      if (join) expect((await as(ctx.painterToken).post(`/api/v1/painter/schemes/${s.id}/join`)).status).toBe(200);
      return s;
    };
    const progress = async (id: string) => (await as(ctx.painterToken).get(`/api/v1/painter/schemes/${id}`)).body.scheme.progress.value as number;
    return { ...ctx, a, b, code, validate, redeem, live, progress };
  }

  it('lists pickable products and stores the selection on the scheme', async () => {
    const extra = await createProduct(admin.token);
    await pool.query(`UPDATE products SET active = FALSE WHERE id = $1`, [extra.id]);
    const list = await as(admin.token).get('/api/v1/admin/schemes/products');
    expect(list.status).toBe(200);
    const ids = (list.body.products as { id: string }[]).map((p) => p.id);
    expect(ids).toContain(product.id);
    expect(ids).not.toContain(extra.id);
    expect(list.body.products[0]).toHaveProperty('category');

    const s = await draft({ productIds: [product.id, product.id] });
    const detail = await as(admin.token).get(`/api/v1/admin/schemes/${s.id}`);
    expect(detail.body.scheme.products.map((p: { id: string }) => p.id)).toEqual([product.id]);
    expect(detail.body.scheme.products[0]).toMatchObject({ name: 'Test Luxury Emulsion', packSize: '20 L', unit: 'L' });
    // No selection = all products, shown as an empty list.
    expect((await draft()).products ?? []).toEqual([]);

    // Inactive or unknown products are refused.
    const bad = await as(admin.token).post('/api/v1/admin/schemes', {
      title: 'Bad products', rewardType: 'gift', rewardDescription: 'Gift', targetMetric: 'points', targetValue: 100,
      startDate: todayIst(), endDate: addDays(todayIst(), 5), productIds: [extra.id],
    });
    expect(bad.status).toBe(400);
  });

  it('counts only scans of the selected products toward a scheme', async () => {
    const t = await setup();
    const onlyA = await t.live({ targetMetric: 'litres', targetValue: 100, productIds: [t.a.id] });
    const all = await t.live({ targetMetric: 'litres', targetValue: 100 });
    const pointsB = await t.live({ targetMetric: 'points', targetValue: 1000, productIds: [t.b.id] });

    expect((await t.redeem(t.code('a'))).status).toBe(200);
    expect((await t.redeem(t.code('b'))).status).toBe(200);
    expect((await t.redeem(t.code('b'))).status).toBe(200);

    expect(await t.progress(onlyA.id)).toBe(20);
    expect(await t.progress(all.id)).toBe(60);
    expect(await t.progress(pointsB.id)).toBe(600);

    // ML packs are stored in litres and count as volume; Kg packs never add litres.
    await pool.query(`UPDATE products SET unit = 'ML', pack_size = '900 ML', pack_volume_litres = 0.9 WHERE id = $1`, [t.a.id]);
    expect(await t.progress(onlyA.id)).toBe(0.9);
    await pool.query(`UPDATE products SET unit = 'Kg', pack_size = '20 Kg' WHERE id = $1`, [t.a.id]);
    expect(await t.progress(onlyA.id)).toBe(0);
    expect(await t.progress(all.id)).toBe(40);

    // The selection is shown to the painter, the dealer and HQ.
    const painterView = (await as(t.painterToken).get(`/api/v1/painter/schemes/${onlyA.id}`)).body.scheme;
    expect(painterView.products.map((p: { id: string }) => p.id)).toEqual([t.a.id]);
    const dealerView = (await as(t.dealerToken).get(`/api/v1/dealer/schemes/${onlyA.id}`)).body.scheme;
    expect(dealerView.products.map((p: { id: string }) => p.id)).toEqual([t.a.id]);
    const hq = (await as(admin.token).get(`/api/v1/admin/schemes/${onlyA.id}`)).body;
    expect(hq.participants[0].progress.value).toBe(0);
  });

  it('validate lists running schemes only when the scan would count toward one', async () => {
    const t = await setup();
    // Nothing joined yet: no question.
    const before = await t.validate(t.code('a'));
    expect(before.body).toMatchObject({ valid: true, runningSchemes: [] });

    const onlyB = await t.live({ targetMetric: 'litres', targetValue: 100, productIds: [t.b.id] });
    await t.live({ targetMetric: 'points', targetValue: 100 }, false); // approved but not joined
    await t.live({ startDate: addDays(todayIst(), 3), endDate: addDays(todayIst(), 10) }); // upcoming
    const notApproved = await draft();
    await publish(notApproved.id);

    expect((await t.validate(t.code('a'))).body.runningSchemes).toEqual([]);
    const forB = (await t.validate(t.code('b'))).body.runningSchemes as Running;
    expect(forB).toEqual([{ id: onlyB.id, title: onlyB.title }]);

    // A litres scheme does not ask about a Kg pack (it adds no volume); a points scheme still does.
    const pts = await t.live({ targetMetric: 'points', targetValue: 500, productIds: [t.b.id] });
    await pool.query(`UPDATE products SET unit = 'Kg', pack_size = '20 Kg' WHERE id = $1`, [t.b.id]);
    expect(((await t.validate(t.code('b'))).body.runningSchemes as Running).map((x) => x.id)).toEqual([pts.id]);

    // Closed schemes stop asking.
    await as(admin.token).post(`/api/v1/admin/schemes/${pts.id}/close`);
    expect((await t.validate(t.code('b'))).body.runningSchemes).toEqual([]);
  });

  it('YES (default) counts the scan, NO keeps it out of schemes; cash and points are unchanged', async () => {
    const t = await setup();
    const s = await t.live({ targetMetric: 'litres', targetValue: 100 });

    const yes = await t.redeem(t.code('a'));
    expect(yes.status).toBe(200);
    expect(yes.body.receipt.schemes).toEqual([{ id: s.id, title: s.title }]);

    const no = await t.redeem(t.code('a'), { addToSchemes: false });
    expect(no.status).toBe(200);
    expect(no.body.receipt).toMatchObject({ cashPaid: 150, pointsCredited: 300, schemes: [] });
    const explicitYes = await t.redeem(t.code('b'), { addToSchemes: true });
    expect(explicitYes.body.receipt.schemes).toHaveLength(1);

    expect(await t.progress(s.id)).toBe(40);
    const flags = await pool.query(`SELECT count_in_schemes FROM qr_scans WHERE painter_id = $1 AND status = 'valid' ORDER BY scanned_at`, [t.painter.id]);
    expect(flags.rows.map((r) => r.count_in_schemes)).toEqual([true, false, true]);
    const bal = await pool.query(`SELECT reward_points FROM painters WHERE id = $1`, [t.painter.id]);
    expect(Number(bal.rows[0].reward_points)).toBe(900);

    expect((await t.redeem(t.code('a'), { addToSchemes: 'no' })).status).toBe(400);
  });

  it('NO without a running scheme does not exclude the scan', async () => {
    const t = await setup();
    expect((await t.redeem(t.code('a'), { addToSchemes: false })).status).toBe(200);
    // The painter joins afterwards: the earlier in-window scan counts as it always did.
    const s = await t.live({ targetMetric: 'points', targetValue: 1000 });
    expect(await t.progress(s.id)).toBe(300);
  });

  it('locks the product selection after publishing', async () => {
    const other = await createProduct(admin.token);
    const s = await draft({ productIds: [product.id] });
    const edited = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { productIds: [product.id, other.id] });
    expect(edited.status).toBe(200);
    expect(edited.body.scheme.products).toHaveLength(2);
    await publish(s.id);

    const locked = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { productIds: [product.id] });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('scheme_locked');
    expect(locked.body.error.details.fields).toContain('productIds');
    const toAll = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { productIds: null });
    expect(toAll.status).toBe(409);
    // Sending the same selection (in any order) with other edits is fine.
    const same = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { productIds: [other.id, product.id], title: 'Same products' });
    expect(same.status).toBe(200);
    expect(same.body.scheme.products).toHaveLength(2);
  });
});

describe('scheme lifecycle', () => {
  it('locks terms after publishing; closing shows the scheme as ended and stops joining', async () => {
    const { dealerToken, painterToken } = await dealerWithPainter();
    const s = await draft();
    await publish(s.id);
    await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/approve`);

    const locked = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { targetValue: 10 });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe('scheme_locked');
    const renamed = await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { title: 'Goa Trip — extended', endDate: addDays(todayIst(), 45) });
    expect(renamed.status).toBe(200);
    expect(renamed.body.scheme).toMatchObject({ title: 'Goa Trip — extended', endDate: addDays(todayIst(), 45) });
    expect((await as(admin.token).del(`/api/v1/admin/schemes/${s.id}`)).status).toBe(409);

    expect((await as(admin.token).post(`/api/v1/admin/schemes/${s.id}/close`)).body.scheme).toMatchObject({ status: 'closed', state: 'ended' });
    const view = (await as(painterToken).get(`/api/v1/painter/schemes/${s.id}`)).body.scheme;
    expect(view).toMatchObject({ state: 'ended', canJoin: false });
    expect((await as(painterToken).post(`/api/v1/painter/schemes/${s.id}/join`)).status).toBe(409);
    expect((await as(dealerToken).post(`/api/v1/dealer/schemes/${s.id}/decline`)).status).toBe(409);
    expect((await as(admin.token).patch(`/api/v1/admin/schemes/${s.id}`, { title: 'Again' })).status).toBe(409);
  });

  it('validates input, deletes drafts, and serves an uploaded banner publicly', async () => {
    const bad = await as(admin.token).post('/api/v1/admin/schemes', { title: 'X', rewardType: 'car', targetMetric: 'litres', targetValue: 0 });
    expect(bad.status).toBe(400);
    const backwards = await as(admin.token).post('/api/v1/admin/schemes', {
      title: 'Backwards', rewardType: 'gift', rewardDescription: 'Gift', targetMetric: 'points', targetValue: 100,
      startDate: todayIst(), endDate: addDays(todayIst(), -1),
    });
    expect(backwards.status).toBe(400);

    const s = await draft();
    const fake = await api().post(`/api/v1/admin/schemes/${s.id}/banner`).set(bearer(admin.token))
      .attach('image', Buffer.from('<svg onload=alert(1)>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);
    const up = await api().post(`/api/v1/admin/schemes/${s.id}/banner`).set(bearer(admin.token))
      .attach('image', PNG, { filename: 'goa.png', contentType: 'image/png' });
    expect(up.status).toBe(200);
    const url = up.body.scheme.bannerUrl as string;
    expect(url).toMatch(/^\/schemes\/images\/[0-9a-f-]{36}\.png$/);
    expect(up.body.scheme.bannerKey).toBeUndefined();
    const img = await api().get(`/api/v1${url}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await api().get('/api/v1/schemes/images/..%2F..%2Fkyc%2Fx.png')).status).toBe(404);

    expect((await as(admin.token).del(`/api/v1/admin/schemes/${s.id}`)).body.removed).toBe(true);
    expect((await api().get(`/api/v1${url}`)).status).toBe(404);
  });
});

describe('scheme RBAC', () => {
  it('denies staff without the schemes permission and limits view-only staff', async () => {
    const none = await createAdmin({ lifeStore: { view: true } });
    expect((await as(none.token).get('/api/v1/admin/schemes')).status).toBe(403);
    expect((await as(none.token).post('/api/v1/admin/schemes', {})).status).toBe(403);

    const viewer = await createAdmin({ schemes: { view: true } });
    expect((await as(viewer.token).get('/api/v1/admin/schemes')).status).toBe(200);
    const s = await draft();
    expect((await as(viewer.token).get(`/api/v1/admin/schemes/${s.id}`)).status).toBe(200);
    expect((await as(viewer.token).patch(`/api/v1/admin/schemes/${s.id}`, { title: 'Nope' })).status).toBe(403);
    expect((await as(viewer.token).post(`/api/v1/admin/schemes/${s.id}/publish`)).status).toBe(403);
    expect((await as(viewer.token).get(`/api/v1/admin/schemes/${s.id}/export`)).status).toBe(403);

    // Editors can draft but publishing needs schemes.approve.
    const editor = await createAdmin({ schemes: { view: true, edit: true } });
    expect((await as(editor.token).patch(`/api/v1/admin/schemes/${s.id}`, { title: 'Edited by editor' })).status).toBe(200);
    expect((await as(editor.token).post(`/api/v1/admin/schemes/${s.id}/publish`)).status).toBe(403);

    // Dealers and painters cannot reach admin routes at all.
    const { dealerToken, painterToken } = await dealerWithPainter();
    expect((await as(dealerToken).get('/api/v1/admin/schemes')).status).toBe(403);
    expect((await as(painterToken).get('/api/v1/dealer/schemes')).status).toBe(403);
  });
});
