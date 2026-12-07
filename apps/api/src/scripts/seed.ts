/** Idempotent demo data for local development: one Super Admin, dealers, painters and the product catalogue. */
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { pool } from '../db.js';
import { fullPermissions } from '../middleware/auth.js';
import { ROLE_TEMPLATES } from '../routes/adminStaff.js';
import { remapDealers } from '../services/salesmen.js';

if (config.isProd && !process.env.SEED_ALLOW_PRODUCTION) {
  throw new Error('Refusing to seed demo data in production');
}

const email = (process.env.SEED_ADMIN_EMAIL ?? 'admin@orionpaints.local').toLowerCase();
const existing = await pool.query(`SELECT 1 FROM internal_users WHERE email = $1`, [email]);
if (!existing.rows[0]) {
  const generated = !process.env.SEED_ADMIN_PASSWORD;
  const password = process.env.SEED_ADMIN_PASSWORD || randomBytes(12).toString('base64url');
  await pool.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, approval_limit, permissions, mfa_enabled)
     VALUES ('Orion Super Admin', $1, $2, 'Operations', 'Super Admin', 10000000, $3, FALSE)`,
    [email, await bcrypt.hash(password, 12), JSON.stringify(fullPermissions())],
  );
  console.log(`Super Admin created: ${email}`);
  if (generated) console.log(`Generated password (shown once, change after first login): ${password}`);
}

// Optional second staff member so the credit-note maker-checker flow can be tried locally.
const checkerEmail = process.env.SEED_CHECKER_EMAIL?.toLowerCase();
if (checkerEmail && !(await pool.query(`SELECT 1 FROM internal_users WHERE email = $1`, [checkerEmail])).rows[0]) {
  const generated = !process.env.SEED_CHECKER_PASSWORD;
  const password = process.env.SEED_CHECKER_PASSWORD || randomBytes(12).toString('base64url');
  const perms = { creditNotes: { view: true, approve: true, export: true }, dealers: { view: true }, orders: { view: true } };
  await pool.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, approval_limit, permissions, mfa_enabled)
     VALUES ('Accounts Checker', $1, $2, 'Finance', 'Finance Approver', 50000, $3, FALSE)`,
    [checkerEmail, await bcrypt.hash(password, 12), JSON.stringify(perms)],
  );
  console.log(`Accounts Checker created: ${checkerEmail} (CN approval limit ₹50,000)`);
  if (generated) console.log(`Generated password (shown once): ${password}`);
}

const products = [
  ['LUX20', 'Orion Royale Luxury Emulsion', 'Interior Luxury Emulsion', '20 L', 'L', 20, 9800, 7900, 150, 300, '#FFB703'],
  ['LUX10', 'Orion Royale Luxury Emulsion', 'Interior Luxury Emulsion', '10 L', 'L', 10, 5100, 4100, 75, 150, '#FFB703'],
  ['EXT20', 'Orion WeatherShield Exterior', 'Exterior Premium Emulsion', '20 L', 'L', 20, 8600, 6900, 120, 240, '#FB8500'],
  ['PRM20', 'Orion SureBond Wall Primer', 'Other', '20 L', 'L', 20, 3400, 2750, 50, 100, '#94A3B8'],
  ['PUE04', 'Orion GlossGuard PU Enamel', 'Hi-Gloss Enamel', '4 L', 'L', 4, 2200, 1780, 40, 80, '#F43F5E'],
  ['WPF20', 'Orion DampLock Waterproofing', 'Other', '20 L', 'L', 20, 7200, 5800, 100, 200, '#0EA5E9'],
  ['PTY40', 'Orion SmoothCoat Wall Putty', 'Other', '40 Kg', 'Kg', 40, 1250, 990, 20, 40, '#E2E8F0'],
];
for (const p of products) {
  await pool.query(
    `INSERT INTO products (sku, name, category, pack_size, unit, pack_volume_litres, mrp, dealer_price,
                           default_cash_value, default_points_value, color_swatch)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (sku) DO NOTHING`,
    p,
  );
}

const dealers = [
  ['DLR-JPR-001', 'Shree Balaji Paints & Hardware', 'Ramesh Agarwal', '9000000001', 'North', 'Rajasthan', 'Jaipur', 26.9124, 75.7873, 'Jaipur'],
  ['DLR-PUN-001', 'Sai Colour World', 'Sunil Patil', '9000000002', 'West', 'Maharashtra', 'Pune', 18.5204, 73.8567, 'Pune'],
];
for (const d of dealers) {
  await pool.query(
    `INSERT INTO dealers (code, name, contact_person, phone, region, state, city, latitude, longitude, district)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (code) DO UPDATE SET district = COALESCE(dealers.district, EXCLUDED.district)`,
    d,
  );
}

// Demo field salesman covering a few Rajasthan districts: every dealer there (e.g. DLR-JPR-001) maps to them.
const salesmanEmail = (process.env.SEED_SALESMAN_EMAIL ?? 'salesman@orionpaints.local').toLowerCase();
if (!(await pool.query(`SELECT 1 FROM internal_users WHERE email = $1`, [salesmanEmail])).rows[0]) {
  const generated = !process.env.SEED_SALESMAN_PASSWORD;
  const password = process.env.SEED_SALESMAN_PASSWORD || randomBytes(12).toString('base64url');
  const t = ROLE_TEMPLATES.Salesman;
  const { rows } = await pool.query(
    `INSERT INTO internal_users (name, email, password_hash, department, role_name, approval_limit, permissions, mfa_enabled)
     VALUES ('Demo Salesman', $1, $2, 'Salesman', $3, 0, $4, FALSE) RETURNING id`,
    [salesmanEmail, await bcrypt.hash(password, 12), t.roleName, JSON.stringify(t.permissions)],
  );
  for (const district of ['Jaipur', 'Ajmer', 'Tonk', 'Sikar']) {
    await pool.query(
      `INSERT INTO salesman_districts (district_key, district, user_id) VALUES (lower($1), $1, $2) ON CONFLICT (district_key) DO NOTHING`,
      [district, rows[0].id],
    );
  }
  console.log(`Demo salesman created: ${salesmanEmail} (districts Jaipur, Ajmer, Tonk, Sikar)`);
  if (generated) console.log(`Generated password (shown once): ${password}`);
}
await remapDealers(pool);

const painters = [
  ['Mohan Lal Saini', '9000000011', 'verified', 'DLR-JPR-001', 'North', 'Jaipur'],
  ['Imran Khan', '9000000012', 'pending', 'DLR-JPR-001', 'North', 'Jaipur'],
  ['Ganesh Shinde', '9000000013', 'verified', 'DLR-PUN-001', 'West', 'Pune'],
];
for (const [name, phone, kyc, dealerCode, region, city] of painters) {
  await pool.query(
    `INSERT INTO painters (name, phone, kyc_status, mapped_dealer_id, region, city)
     VALUES ($1,$2,$3,(SELECT id FROM dealers WHERE code = $4),$5,$6) ON CONFLICT (phone) DO NOTHING`,
    [name, phone, kyc, dealerCode, region, city],
  );
}

console.log('Seed complete: 7 products, 2 dealers (phones 9000000001-2), 3 painters (phones 9000000011-13), 1 demo salesman.');
await pool.end();
