import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { makeToken, verifyToken } from '../src/lib/qrToken.js';
import { base32Encode, totpAt, verifyTotp } from '../src/lib/totp.js';
import { api, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string; sku: string };

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(() => pool.end());

const redeem = (token: string, body: Record<string, unknown>) =>
  api().post('/api/v1/dealer/qr/redeem').set(bearer(token)).send({ cashConfirmedPaid: true, deviceId: 'counter-1', ...body });

describe('QR token cryptography', () => {
  it('round-trips a genuine token and rejects a tampered one', () => {
    const t = makeToken('ORN-LUX20-B1-0001');
    expect(t).toMatch(/^OP1\.[A-Za-z0-9_-]+\.[0-9a-f]{16}$/);
    expect(verifyToken(t)).toBe('ORN-LUX20-B1-0001');
    expect(verifyToken(makeToken('ORN-LUX20-B1-0001').replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBeNull();
    const forgedSerial = `OP1.${Buffer.from('ORN-LUX20-B1-0002').toString('base64url')}.${t.split('.')[2]}`;
    expect(verifyToken(forgedSerial)).toBeNull();
  });

  it('TOTP matches the RFC 6238 SHA-1 test vector', () => {
    const key = Buffer.from('12345678901234567890');
    expect(totpAt(key, 59_000)).toBe('287082');
    expect(verifyTotp(base32Encode(key), '287082', 59_000)).toBe(true);
    expect(verifyTotp(base32Encode(key), '000000', 59_000)).toBe(false);
  });
});

describe('authentication', () => {
  it('routes a phone to dealer or painter and rejects unknown numbers', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    expect((await loginByOtp(dealer.phone)).role).toBe('dealer');
    expect((await loginByOtp(painter.phone)).role).toBe('painter');
    const unknown = await api().post('/api/v1/auth/otp/send').send({ phone: '9111111111' });
    expect(unknown.status).toBe(404);
  });

  it('accepts +91 formatting, rejects a wrong OTP, and an OTP works only once', async () => {
    const dealer = await createDealer();
    const sent = await api().post('/api/v1/auth/otp/send').send({ phone: `+91 ${dealer.phone}` });
    expect(sent.status).toBe(200);
    const wrong = sent.body.devOtp === '000000' ? '000001' : '000000';
    expect((await api().post('/api/v1/auth/otp/verify').send({ phone: dealer.phone, otp: wrong, deviceId: 'd' })).status).toBe(401);
    expect((await api().post('/api/v1/auth/otp/verify').send({ phone: dealer.phone, otp: sent.body.devOtp, deviceId: 'd' })).status).toBe(200);
    expect((await api().post('/api/v1/auth/otp/verify').send({ phone: dealer.phone, otp: sent.body.devOtp, deviceId: 'd' })).status).toBe(401);
  });

  it('limits OTP sends to 3 per phone per 10 minutes', async () => {
    const dealer = await createDealer();
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await api().post('/api/v1/auth/otp/send').send({ phone: dealer.phone })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('rotates refresh tokens (old one stops working)', async () => {
    const dealer = await createDealer();
    const session = await loginByOtp(dealer.phone);
    const first = await api().post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken });
    expect(first.status).toBe(200);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken })).status).toBe(401);
    expect((await api().get('/api/v1/dealer/me').set(bearer(first.body.accessToken))).status).toBe(200);
  });

  it('rejects a bad admin password and keeps roles apart', async () => {
    expect((await api().post('/api/v1/auth/admin/login').send({ email: admin.email, password: 'nope' })).status).toBe(401);
    const dealer = await createDealer();
    const session = await loginByOtp(dealer.phone);
    expect((await api().get('/api/v1/admin/products').set(bearer(session.accessToken))).status).toBe(403);
    expect((await api().get('/api/v1/dealer/painters').set(bearer(admin.token))).status).toBe(403);
    expect((await api().get('/api/v1/admin/products')).status).toBe(401);
  });
});

describe('RBAC', () => {
  it('enforces the per-module permission matrix', async () => {
    const viewer = await createAdmin({ products: { view: true }, qrBatches: { view: true } });
    expect((await api().get('/api/v1/admin/products').set(bearer(viewer.token))).status).toBe(200);
    const create = await api().post('/api/v1/admin/qr-batches').set(bearer(viewer.token)).send({});
    expect(create.status).toBe(403);
    const { batch } = await createBatch(admin.token, product.id);
    expect((await api().patch(`/api/v1/admin/qr-batches/${batch.id}/status`).set(bearer(viewer.token)).send({ status: 'blocked' })).status).toBe(403);
    expect((await api().get(`/api/v1/admin/qr-batches/${batch.id}/export-csv`).set(bearer(viewer.token))).status).toBe(403);
  });

  it('revoking a staff account takes effect on the next request', async () => {
    const staff = await createAdmin();
    await pool.query(`UPDATE internal_users SET status = 'disabled' WHERE id = $1`, [staff.id]);
    expect((await api().get('/api/v1/admin/products').set(bearer(staff.token))).status).toBe(401);
  });
});

describe('products', () => {
  it('validates, updates, and deactivates instead of deleting a SKU that has batches', async () => {
    const bad = await api().post('/api/v1/admin/products').set(bearer(admin.token)).send({ sku: 'x' });
    expect(bad.status).toBe(400);
    const p = await createProduct(admin.token);
    const dup = await api().post('/api/v1/admin/products').set(bearer(admin.token)).send({
      sku: p.sku, name: 'Dup', category: 'Wall Putty', packSize: '40 Kg', unit: 'Kg', packVolumeLitres: 40, mrp: 10, dealerPrice: 9, defaultCashValue: 1, defaultPointsValue: 1,
    });
    expect(dup.status).toBe(409);
    const patched = await api().patch(`/api/v1/admin/products/${p.id}`).set(bearer(admin.token)).send({ defaultCashValue: 175 });
    expect(patched.body.product.defaultCashValue).toBe(175);
    expect(patched.body.product.active).toBe(true);

    await createBatch(admin.token, p.id);
    const del = await api().delete(`/api/v1/admin/products/${p.id}`).set(bearer(admin.token));
    expect(del.body).toMatchObject({ removed: false, deactivated: true });
    const unused = await createProduct(admin.token);
    expect((await api().delete(`/api/v1/admin/products/${unused.id}`).set(bearer(admin.token))).body.removed).toBe(true);
  });
});

describe('QR batches', () => {
  it('generates unique signed codes with product defaults and a liability summary', async () => {
    const { batch, codes } = await createBatch(admin.token, product.id, { totalQrCount: 12_000 });
    expect(codes).toHaveLength(12_000);
    expect(new Set(codes.map((c) => c.encrypted_token)).size).toBe(12_000);
    expect(verifyToken(codes[0].encrypted_token)).toBe(codes[0].serial_number);
    expect(batch.totalCashLiability).toBe(12_000 * 150);
    expect(Number(batch.totalPoints)).toBe(12_000 * 300);

    const csv = await api().get(`/api/v1/admin/qr-batches/${batch.id}/export-csv`).set(bearer(admin.token));
    const lines = csv.text.trim().split('\n');
    expect(lines[0]).toBe('serial_number,qr_payload');
    expect(lines).toHaveLength(12_001);
    expect(lines.every((l) => l.split(',').length === 2)).toBe(true); // serial + payload only, no reward values
  });

  it('refuses a duplicate batch number and leaves no partial codes behind', async () => {
    const { batch } = await createBatch(admin.token, product.id);
    const before = await pool.query(`SELECT COUNT(*)::int AS n FROM qr_codes`);
    const dup = await api().post('/api/v1/admin/qr-batches').set(bearer(admin.token))
      .send({ productId: product.id, batchNumber: batch.batchNumber, totalQrCount: 10, mfgDate: '2026-01-01', expDate: '2027-01-01' });
    expect(dup.status).toBe(409);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM qr_codes`)).rows[0].n).toBe(before.rows[0].n);
  });

  it('searches the registry by serial and filters by status', async () => {
    const { batch, codes } = await createBatch(admin.token, product.id);
    const res = await api().get('/api/v1/admin/qr-codes').query({ search: codes[3].serial_number }).set(bearer(admin.token));
    expect(res.body.total).toBe(1);
    expect(res.body.codes[0].status).toBe('active');
    const all = await api().get('/api/v1/admin/qr-codes').query({ batchId: batch.id, status: 'redeemed' }).set(bearer(admin.token));
    expect(all.body.total).toBe(0);
  });
});

describe('counter redemption', () => {
  it('settles a valid scan: QR redeemed, points credited, CN draft and receipt created', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { batch, codes } = await createBatch(admin.token, product.id);

    const preview = await api().post('/api/v1/dealer/qr/validate').set(bearer(session.accessToken))
      .send({ tokenOrSerial: codes[0].encrypted_token, painterId: painter.id });
    expect(preview.body).toMatchObject({ valid: true, cashToPay: 150, pointsToCredit: 300 });
    // The dry run must not change anything.
    expect((await pool.query(`SELECT status FROM qr_codes WHERE serial_number = $1`, [codes[0].serial_number])).rows[0].status).toBe('active');

    const unconfirmed = await api().post('/api/v1/dealer/qr/redeem').set(bearer(session.accessToken))
      .send({ tokenOrSerial: codes[0].encrypted_token, painterId: painter.id, cashConfirmedPaid: false, deviceId: 'counter-1' });
    expect(unconfirmed.status).toBe(400);

    const res = await redeem(session.accessToken, { tokenOrSerial: codes[0].encrypted_token, painterId: painter.id });
    expect(res.status).toBe(200);
    expect(res.body.receipt).toMatchObject({ cashPaid: 150, pointsCredited: 300, serial: codes[0].serial_number });
    expect(res.body.receipt.painter.rewardPointsBalance).toBe(300);

    // Manual serial fallback works for a second coupon.
    const second = await redeem(session.accessToken, { tokenOrSerial: codes[1].serial_number, painterId: painter.id });
    expect(second.body.receipt.painter.rewardPointsBalance).toBe(600);

    const p = (await pool.query(`SELECT reward_points, lifetime_cash_earned FROM painters WHERE id = $1`, [painter.id])).rows[0];
    expect(p).toEqual({ reward_points: 600, lifetime_cash_earned: 300 });
    const cn = (await pool.query(`SELECT * FROM dealer_credit_notes WHERE dealer_id = $1`, [dealer.id])).rows[0];
    expect(cn).toMatchObject({ total_scans: 2, valid_scans: 2, rejected_scans: 0, total_coupon_cash_value: 300, status: 'draft' });
    expect((await pool.query(`SELECT redeemed_count FROM qr_batches WHERE id = $1`, [batch.id])).rows[0].redeemed_count).toBe(2);
    const ledger = await pool.query(`SELECT points_delta, balance_after FROM wallet_transactions WHERE painter_id = $1 ORDER BY balance_after`, [painter.id]);
    expect(ledger.rows).toEqual([{ points_delta: 300, balance_after: 300 }, { points_delta: 300, balance_after: 600 }]);
  });

  it('ZERO double redemptions when the same coupon is scanned 20 times at once', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { batch, codes } = await createBatch(admin.token, product.id);
    const code = codes[0];

    // Half the requests use the sticker payload and half the printed serial, to cover both lookup paths.
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        redeem(session.accessToken, { tokenOrSerial: i % 2 ? code.serial_number : code.encrypted_token, painterId: painter.id }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('already_redeemed');

    const p = (await pool.query(`SELECT reward_points, lifetime_cash_earned FROM painters WHERE id = $1`, [painter.id])).rows[0];
    expect(p).toEqual({ reward_points: 300, lifetime_cash_earned: 150 });
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM wallet_transactions WHERE painter_id = $1`, [painter.id])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT redeemed_count FROM qr_batches WHERE id = $1`, [batch.id])).rows[0].redeemed_count).toBe(1);
    const cn = (await pool.query(`SELECT * FROM dealer_credit_notes WHERE dealer_id = $1`, [dealer.id])).rows[0];
    expect(cn).toMatchObject({ total_scans: 20, valid_scans: 1, rejected_scans: 19, total_coupon_cash_value: 150 });
    const alerts = await pool.query(`SELECT severity_num FROM fraud_alerts WHERE dealer_id = $1 AND type = 'duplicate_attempt'`, [dealer.id]);
    expect(alerts.rows).toHaveLength(19);
    expect(alerts.rows[0].severity_num).toBe(95);

    // A later re-scan reports who redeemed it and when.
    const again = await redeem(session.accessToken, { tokenOrSerial: code.encrypted_token, painterId: painter.id });
    expect(again.body.error.details.redeemedByPainter).toMatch(/^Painter/);
    expect(again.body.error.details.redeemedAt).toBeTruthy();
  });

  it('two different coupons for the same painter at once both settle with a consistent balance', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { codes } = await createBatch(admin.token, product.id);
    const results = await Promise.all(codes.slice(0, 10).map((c) => redeem(session.accessToken, { tokenOrSerial: c.encrypted_token, painterId: painter.id })));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect((await pool.query(`SELECT reward_points FROM painters WHERE id = $1`, [painter.id])).rows[0].reward_points).toBe(3000);
    const balances = (await pool.query(`SELECT balance_after FROM wallet_transactions WHERE painter_id = $1 ORDER BY balance_after`, [painter.id])).rows.map((r) => r.balance_after);
    expect(balances).toEqual([300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000]);
    expect((await pool.query(`SELECT valid_scans, total_coupon_cash_value FROM dealer_credit_notes WHERE dealer_id = $1`, [dealer.id])).rows[0])
      .toEqual({ valid_scans: 10, total_coupon_cash_value: 1500 });
  });

  it('pause and block stop counter scans immediately; reactivating restores them', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { batch, codes } = await createBatch(admin.token, product.id);
    const setStatus = (status: string) => api().patch(`/api/v1/admin/qr-batches/${batch.id}/status`).set(bearer(admin.token)).send({ status });
    const body = { tokenOrSerial: codes[0].encrypted_token, painterId: painter.id };

    await setStatus('paused');
    expect((await redeem(session.accessToken, body)).body.error.code).toBe('batch_paused');
    await setStatus('blocked');
    expect((await redeem(session.accessToken, body)).body.error.code).toBe('batch_blocked');
    const alert = await pool.query(`SELECT severity_num FROM fraud_alerts WHERE dealer_id = $1 AND type = 'blocked_batch'`, [dealer.id]);
    expect(alert.rows).toEqual([{ severity_num: 85 }]);
    expect((await pool.query(`SELECT reward_points FROM painters WHERE id = $1`, [painter.id])).rows[0].reward_points).toBe(0);
    await setStatus('active');
    expect((await redeem(session.accessToken, body)).status).toBe(200);
  });

  it('returns a distinct rejection for every blocked state', async () => {
    const dealer = await createDealer();
    const other = await createDealer();
    const session = await loginByOtp(dealer.phone);
    const good = await createPainter(dealer.id);
    const { codes } = await createBatch(admin.token, product.id);
    const expired = await createBatch(admin.token, product.id, { mfgDate: '2024-01-01', expDate: '2024-06-30' });
    const southOnly = await createBatch(admin.token, product.id, { region: 'South' });
    const t = codes[0].encrypted_token;
    const codeOf = async (b: Record<string, unknown>) => (await redeem(session.accessToken, b)).body.error?.code;

    expect(await codeOf({ tokenOrSerial: 'ORN-DOES-NOT-EXIST-0001', painterId: good.id })).toBe('invalid_qr');
    const forged = `OP1.${Buffer.from(codes[0].serial_number).toString('base64url')}.0123456789abcdef`;
    expect(await codeOf({ tokenOrSerial: forged, painterId: good.id })).toBe('invalid_qr');
    expect(await codeOf({ tokenOrSerial: expired.codes[0].encrypted_token, painterId: good.id })).toBe('batch_expired');
    expect(await codeOf({ tokenOrSerial: southOnly.codes[0].encrypted_token, painterId: good.id })).toBe('region_mismatch');
    expect(await codeOf({ tokenOrSerial: t, painterId: (await createPainter(dealer.id, { status: 'hold' })).id })).toBe('painter_on_hold');
    expect(await codeOf({ tokenOrSerial: t, painterId: (await createPainter(dealer.id, { kyc: 'rejected' })).id })).toBe('kyc_rejected');
    expect(await codeOf({ tokenOrSerial: t, painterId: (await createPainter(other.id)).id })).toBe('painter_not_mapped');
    expect(await codeOf({ tokenOrSerial: t, painterId: '00000000-0000-4000-8000-000000000000' })).toBe('painter_not_found');
    // KYC-pending painters are allowed (PRD: only `rejected` blocks).
    expect((await redeem(session.accessToken, { tokenOrSerial: t, painterId: (await createPainter(dealer.id, { kyc: 'pending' })).id })).status).toBe(200);

    await pool.query(`UPDATE dealers SET status = 'hold' WHERE id = $1`, [dealer.id]);
    expect(await codeOf({ tokenOrSerial: codes[1].encrypted_token, painterId: good.id })).toBe('dealer_on_hold');
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM fraud_alerts WHERE dealer_id = $1 AND type = 'unauthorized_dealer'`, [dealer.id])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT status FROM qr_codes WHERE serial_number = $1`, [codes[1].serial_number])).rows[0].status).toBe('active');
  });

  it('raises geo_mismatch beyond 50 km and velocity_spike beyond 15 scans in 5 minutes', async () => {
    const dealer = await createDealer({ lat: 26.9124, lng: 75.7873 }); // Jaipur
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { codes } = await createBatch(admin.token, product.id);

    await redeem(session.accessToken, { tokenOrSerial: codes[0].encrypted_token, painterId: painter.id, lat: 26.95, lng: 75.8, deviceId: 'geo-dev' });
    expect((await pool.query(`SELECT 1 FROM fraud_alerts WHERE dealer_id = $1 AND type = 'geo_mismatch'`, [dealer.id])).rowCount).toBe(0);
    const far = await redeem(session.accessToken, { tokenOrSerial: codes[1].encrypted_token, painterId: painter.id, lat: 28.6139, lng: 77.209, deviceId: 'geo-dev' }); // Delhi
    expect(far.status).toBe(200);
    expect((await pool.query(`SELECT severity_num FROM fraud_alerts WHERE dealer_id = $1 AND type = 'geo_mismatch'`, [dealer.id])).rows).toEqual([{ severity_num: 75 }]);

    for (const c of codes.slice(2, 20)) await redeem(session.accessToken, { tokenOrSerial: c.encrypted_token, painterId: painter.id, deviceId: 'fast-dev' });
    const spikes = await pool.query(`SELECT severity_num FROM fraud_alerts WHERE dealer_id = $1 AND type = 'velocity_spike'`, [dealer.id]);
    expect(spikes.rows).toEqual([{ severity_num: 80 }]); // one alert, not one per scan
  });

  it('limits a device to 30 scans per minute', async () => {
    const dealer = await createDealer();
    const painter = await createPainter(dealer.id);
    const session = await loginByOtp(dealer.phone);
    const { codes } = await createBatch(admin.token, product.id, { totalQrCount: 40 });
    const statuses: number[] = [];
    for (const c of codes.slice(0, 32)) statuses.push((await redeem(session.accessToken, { tokenOrSerial: c.encrypted_token, painterId: painter.id, deviceId: 'busy' })).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
  });

  it('audit log is append-only', async () => {
    await expect(pool.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'qr.redeem'`)).rows[0].n).toBeGreaterThan(0);
  });
});

describe('overview', () => {
  it('returns headline KPIs including the scans made above', async () => {
    const res = await api().get('/api/v1/admin/overview').set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.kpis.qrGenerated).toBeGreaterThan(12_000);
    expect(res.body.kpis.validScans).toBeGreaterThan(0);
    expect(res.body.kpis.totalScans).toBeGreaterThan(res.body.kpis.validScans);
    expect(res.body.kpis.openHighSeverityAlerts).toBeGreaterThan(0);
    expect(res.body.recentScans.length).toBeGreaterThan(0);
  });
});
