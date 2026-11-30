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

export async function createAdmin(permissions: Permissions = fullPermissions()) {
  const email = `staff${next()}-${run.toLowerCase()}@test.local`;
  const { rows } = await pool.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, permissions, mfa_enabled)
     VALUES ('Test Staff', $1, $2, 'Operations', 'Tester', $3, FALSE) RETURNING id`,
    [email, await bcrypt.hash(TEST_PASSWORD, 4), JSON.stringify(permissions)],
  );
  const res = await api().post('/api/v1/auth/admin/login').send({ email, password: TEST_PASSWORD });
  if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.body)}`);
  return { id: rows[0].id as string, email, password: TEST_PASSWORD, token: res.body.accessToken as string };
}

export async function createDealer(over: { region?: string; lat?: number; lng?: number } = {}) {
  const n = next();
  const phone = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const { rows } = await pool.query(
    `INSERT INTO dealers (code, name, contact_person, phone, region, state, city, latitude, longitude)
     VALUES ($1, $2, 'Owner', $3, $4, 'Rajasthan', 'Jaipur', $5, $6) RETURNING id`,
    [`DLR-${run}-${n}`, `Test Dealer ${n}`, phone, over.region ?? 'North', over.lat ?? null, over.lng ?? null],
  );
  return { id: rows[0].id as string, phone };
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
      sku: `T${run}${next()}`, name: 'Test Luxury Emulsion', category: 'Luxury Emulsion', packSize: '20 L', unit: 'L',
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
