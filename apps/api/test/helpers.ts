import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';
import { fullPermissions, type Permissions } from '../src/middleware/auth.js';

export const app = createApp();
export const api = () => request(app);

let seq = 0;
const next = () => String(++seq).padStart(4, '0');
const run = randomUUID().slice(0, 6).toUpperCase();
const TEST_PASSWORD = `pw-${randomUUID()}`;

export async function createAdmin(permissions: Permissions = fullPermissions(), opts: { approvalLimit?: number; roleName?: string; region?: string } = {}) {
  const email = `staff${next()}-${run.toLowerCase()}@test.local`;
  const { rows } = await pool.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, permissions, mfa_enabled, approval_limit, region)
     VALUES ('Test Staff', $1, $2, 'Operations', $5, $3, FALSE, $4, $6) RETURNING id`,
    [email, await bcrypt.hash(TEST_PASSWORD, 4), JSON.stringify(permissions), opts.approvalLimit ?? 10_000_000,
      opts.roleName ?? 'Tester', opts.region ?? 'All India'],
  );
  const res = await api().post('/api/v1/auth/admin/login').send({ email, password: TEST_PASSWORD });
  if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`);
  return { id: rows[0].id as string, email, password: TEST_PASSWORD, token: res.body.accessToken as string };
}

export async function createDealer(over: { region?: string; lat?: number; lng?: number; creditLimit?: number; name?: string } = {}) {
  const n = next();
  const phone = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const limit = over.creditLimit ?? 500_000;
  const { rows } = await pool.query(
    `INSERT INTO dealers (code, name, contact_person, phone, region, state, city, latitude, longitude, credit_limit, credit_available)
     VALUES ($1, $2, 'Owner', $3, $4, 'Rajasthan', 'Jaipur', $5, $6, $7, $7) RETURNING id, code`,
    [`DLR-${run}-${n}`, over.name ?? `Test Dealer ${n}`, phone, over.region ?? 'North', over.lat ?? null, over.lng ?? null, limit],
  );
  return { id: rows[0].id as string, phone, code: rows[0].code as string };
}

export async function createPainter(dealerId: string, over: { kyc?: string; status?: string } = {}) {
  const phone = `97${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const { rows } = await pool.query(
    `INSERT INTO painters (name, phone, kyc_status, status, mapped_dealer_id, region, city)
     VALUES ($1, $2, $3, $4, $5, 'North', 'Jaipur') RETURNING id`,
    [`Painter ${next()}`, phone, over.kyc ?? 'verified', over.status ?? 'active', dealerId],
  );
  return { id: rows[0].id as string, phone };
}

/** Full OTP login through the public API, exactly as the mobile app does it. */
export async function loginByOtp(phone: string) {
  const sent = await api().post('/api/v1/auth/otp/send').send({ phone });
  if (sent.status !== 200) throw new Error(`otp send failed: ${JSON.stringify(sent.body)}`);
  const res = await api().post('/api/v1/auth/otp/verify').send({ phone, otp: sent.body.devOtp, deviceId: 'test-device' });
  if (res.status !== 200) throw new Error(`otp verify failed: ${JSON.stringify(res.body)}`);
  return res.body as { accessToken: string; refreshToken: string; role: string; profile: { id: string } };
}

export async function createProduct(adminToken: string) {
  const res = await api()
    .post('/api/v1/admin/products')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      sku: `T${run}${next()}`, name: 'Test Luxury Emulsion', category: 'Interior Luxury Emulsion', packSize: '20 L', unit: 'L',
      packVolumeLitres: 20, mrp: 9800, dealerPrice: 7900, defaultCashValue: 150, defaultPointsValue: 300,
    });
  if (res.status !== 201) throw new Error(`product create failed: ${JSON.stringify(res.body)}`);
  return res.body.product as { id: string; sku: string };
}

export async function createBatch(adminToken: string, productId: string, over: Record<string, unknown> = {}) {
  const res = await api()
    .post('/api/v1/admin/qr-batches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ productId, batchNumber: `B${run}${next()}`, totalQrCount: 25, mfgDate: '2026-01-01', expDate: '2099-12-31', ...over });
  if (res.status !== 201) throw new Error(`batch create failed: ${JSON.stringify(res.body)}`);
  const codes = await pool.query(`SELECT serial_number, encrypted_token FROM qr_codes WHERE batch_id = $1 ORDER BY serial_number`, [res.body.batch.id]);
  return { batch: res.body.batch as { id: string; batchNumber: string; totalCashLiability: number; totalPoints: string }, codes: codes.rows as { serial_number: string; encrypted_token: string }[] };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Moves all of a dealer's scans and its CN draft into the previous (closed) month, as if made last month. */
export async function backdateToPreviousMonth(dealerId: string, prevMonth: string) {
  await pool.query(`UPDATE qr_scans SET scanned_at = ($2::text || '-15T12:00:00+05:30')::timestamptz WHERE dealer_id = $1`, [dealerId, prevMonth]);
  await pool.query(
    `UPDATE dealer_credit_notes SET reconciliation_month = $2::text, cn_date = ($2::text || '-15')::date,
       cn_number = 'CN-' || replace($2::text, '-', '') || '15-' || (SELECT code FROM dealers WHERE id = $1)
     WHERE dealer_id = $1`,
    [dealerId, prevMonth],
  );
}
