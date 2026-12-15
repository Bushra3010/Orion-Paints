import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { ACTIONS, MODULES, requirePermission, type AdminUser, type Permissions } from '../middleware/auth.js';
import { districtConflicts, districtKey, districtKeySql, districtLabel, SALESMAN_DEPARTMENT, setSalesmanDistricts } from '../services/salesmen.js';
import { REGIONS } from './adminDealers.js';

/** Module 11: RBAC & internal staff management. */
export const adminStaffRouter = Router();

export const DEPARTMENTS = ['Finance', 'Sales', 'KYC Verification', 'Dealer Support', 'Operations', 'Marketing', 'Audit', 'Salesman'] as const;
const STAFF_REGIONS = ['All India', ...REGIONS] as const;

const P = (mods: Partial<Record<(typeof MODULES)[number], (typeof ACTIONS)[number][]>>): Permissions =>
  Object.fromEntries(Object.entries(mods).map(([m, acts]) => [m, Object.fromEntries(acts!.map((a) => [a, true]))]));

/** Starting points for the permission matrix by department; HQ can adjust every box. */
export const ROLE_TEMPLATES: Record<(typeof DEPARTMENTS)[number], { roleName: string; approvalLimit: number; permissions: Permissions }> = {
  Finance: { roleName: 'Accounts Executive', approvalLimit: 50_000, permissions: P({ creditNotes: ['view', 'edit', 'approve', 'export'], dealers: ['view', 'approve'], orders: ['view'], analytics: ['view'] }) },
  Sales: { roleName: 'Sales Manager', approvalLimit: 0, permissions: P({ dealers: ['view', 'edit'], painters: ['view'], orders: ['view', 'edit'], products: ['view'], analytics: ['view', 'export'], tasks: ['view', 'edit'] }) },
  'KYC Verification': { roleName: 'KYC Officer', approvalLimit: 0, permissions: P({ painters: ['view', 'edit', 'approve'], kawach: ['view', 'edit'] }) },
  'Dealer Support': { roleName: 'Dealer Support Executive', approvalLimit: 0, permissions: P({ dealers: ['view', 'edit'], painters: ['view', 'edit'], orders: ['view', 'edit'], qrBatches: ['view'], fraud: ['view'] }) },
  Operations: { roleName: 'Operations Executive', approvalLimit: 0, permissions: P({ products: ['view', 'edit'], qrBatches: ['view', 'edit', 'export'], orders: ['view', 'edit'], lifeStore: ['view', 'edit'], kawach: ['view', 'edit', 'export'] }) },
  Marketing: { roleName: 'Marketing Manager', approvalLimit: 0, permissions: P({ lifeStore: ['view', 'edit', 'approve'], painters: ['view'], analytics: ['view', 'export'], qrBatches: ['view'], schemes: ['view', 'edit', 'approve', 'export'] }) },
  // Field salesman: sees only the dealers in their districts (and those dealers' ledger, orders, painters, CNs, Kawach).
  // They can also place orders for their dealers, add products to them, send payment reminders and update their tasks.
  Salesman: { roleName: 'Salesman', approvalLimit: 0, permissions: P({ dealers: ['view'], orders: ['view'], painters: ['view'], creditNotes: ['view'], kawach: ['view'], tasks: ['view'] }) },
  Audit: { roleName: 'Internal Auditor', approvalLimit: 0, permissions: P({ audit: ['view', 'export'], fraud: ['view', 'edit', 'approve'], creditNotes: ['view', 'export'], dealers: ['view'], painters: ['view'], analytics: ['view'] }) },
};

const permissionsSchema = z.partialRecord(z.enum(MODULES), z.partialRecord(z.enum(ACTIONS), z.boolean())).transform((p) => {
  // Keep only granted boxes so the stored JSON stays small and comparable.
  const out: Permissions = {};
  for (const [m, acts] of Object.entries(p)) {
    const granted = Object.entries(acts ?? {}).filter(([, v]) => v);
    if (granted.length) out[m as keyof Permissions] = Object.fromEntries(granted);
  }
  return out;
});

const staffSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160).toLowerCase(),
  department: z.enum(DEPARTMENTS),
  roleName: z.string().trim().min(2).max(80),
  region: z.enum(STAFF_REGIONS),
  approvalLimit: z.number().nonnegative().max(1_000_000_000).multipleOf(0.01),
  permissions: permissionsSchema,
  /** Salesman only: the districts they cover; every dealer in them is mapped to this salesman. */
  districts: z.array(z.string().trim().min(2).max(80)).max(60).optional(),
});

/** Nobody can hand out access they do not hold themselves: every box and the approval limit must be within the granter's. */
function assertWithinOwn(granter: AdminUser, perms: Permissions, approvalLimit: number) {
  const extra: string[] = [];
  for (const [m, acts] of Object.entries(perms)) {
    for (const a of Object.keys(acts ?? {})) {
      if (!granter.permissions[m as keyof Permissions]?.[a as (typeof ACTIONS)[number]]) extra.push(`${m}.${a}`);
    }
  }
  if (extra.length) throw new HttpError(403, 'permission_escalation', `You cannot grant permissions you do not have: ${extra.join(', ')}`, { permissions: extra });
  if (approvalLimit > granter.approval_limit) {
    throw new HttpError(403, 'permission_escalation', `Approval limit cannot exceed your own (₹${granter.approval_limit.toLocaleString('en-IN')})`);
  }
}

/** You may only manage people whose current access is within your own (so nobody can demote or lock out a more senior admin). */
async function assertCanManage(granter: AdminUser, targetId: string) {
  const { rows } = await pool.query(`SELECT approval_limit, permissions, department FROM internal_users WHERE id = $1`, [targetId]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Staff member not found');
  try {
    assertWithinOwn(granter, rows[0].permissions ?? {}, Number(rows[0].approval_limit));
  } catch {
    throw new HttpError(403, 'forbidden', 'This person has access beyond yours, so only a more senior administrator can change their account');
  }
  return rows[0] as { approval_limit: number; permissions: Permissions; department: string };
}

// Easy to read out and type: no look-alike characters (0/O, 1/I/l), always letters and digits, e.g. Orion-7KX9-MP4T.
const TEMP_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const tempPassword = () => {
  const b = randomBytes(8);
  const s = Array.from(b, (x) => TEMP_CHARS[x % TEMP_CHARS.length]).join('');
  const withDigit = /\d/.test(s) ? s : `${s.slice(0, 7)}${2 + (b[0] % 8)}`;
  return `Orion-${withDigit.slice(0, 4)}-${withDigit.slice(4)}`;
};

const SELECT = `
  SELECT u.id, u.name, u.email, u.department, u.role_name AS "roleName", u.region, u.approval_limit AS "approvalLimit",
         u.permissions, u.status, u.mfa_enabled AS "mfaEnabled", (u.totp_secret IS NOT NULL) AS "mfaEnrolled",
         u.must_change_password AS "mustChangePassword", u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
         c.name AS "createdBy",
         COALESCE((SELECT array_agg(sd.district ORDER BY sd.district) FROM salesman_districts sd WHERE sd.user_id = u.id), '{}') AS districts,
         (SELECT COUNT(*)::int FROM dealers d WHERE d.salesman_id = u.id AND d.status <> 'archived') AS "dealerCount"
  FROM internal_users u LEFT JOIN internal_users c ON c.id = u.created_by`;

adminStaffRouter.get('/meta', requirePermission('staff', 'view'), (_req, res) => {
  res.json({ departments: DEPARTMENTS, regions: STAFF_REGIONS, modules: MODULES, actions: ACTIONS, templates: ROLE_TEMPLATES });
});

/** Known districts (from dealers and assignments) with dealer counts and who covers them: the district picker's suggestions. */
adminStaffRouter.get('/districts', requirePermission('staff', 'view'), async (_req, res) => {
  const { rows } = await pool.query(
    `WITH d AS (SELECT ${districtKeySql('district')} AS k, MIN(district) AS district, MIN(state) AS state, COUNT(*)::int AS dealers
                FROM dealers WHERE district IS NOT NULL AND status <> 'archived' GROUP BY 1)
     SELECT COALESCE(sd.district, d.district) AS district, d.state, COALESCE(d.dealers, 0) AS dealers,
            sd.user_id AS "salesmanId", u.name AS "salesmanName"
     FROM d FULL JOIN salesman_districts sd ON sd.district_key = d.k
     LEFT JOIN internal_users u ON u.id = sd.user_id
     ORDER BY 1`,
  );
  res.json({ districts: rows });
});

/** What saving these districts for a salesman would do: the dealers that will be mapped, and districts held by others. */
adminStaffRouter.get('/district-preview', requirePermission('staff', 'view'), async (req, res) => {
  const q = z.object({ districts: z.string().max(4000).default(''), userId: z.string().uuid().optional() }).parse(req.query);
  const list = q.districts.split(',').map(districtLabel).filter((d) => d.length >= 2);
  const [dealers, conflicts] = await Promise.all([
    pool.query(
      `SELECT d.id, d.code, d.name, d.city, d.district, d.state, d.status, d.salesman_override AS "salesmanOverride",
              d.salesman_id AS "salesmanId", u.name AS "salesmanName"
       FROM dealers d LEFT JOIN internal_users u ON u.id = d.salesman_id
       WHERE d.status <> 'archived' AND ${districtKeySql('d.district')} = ANY($1::text[])
       ORDER BY d.district, d.name`,
      [list.map(districtKey)],
    ),
    districtConflicts(pool, list, q.userId ?? null),
  ]);
  // Hand-picked dealers keep their salesman; everyone else in these districts moves to this salesman.
  res.json({
    dealers: dealers.rows.map((d) => ({ ...d, willMap: !d.salesmanOverride || d.salesmanId === (q.userId ?? null) })),
    conflicts,
  });
});

adminStaffRouter.get('/', requirePermission('staff', 'view'), async (req, res) => {
  const q = z.object({ status: z.enum(['active', 'disabled', 'all']).default('all'), search: z.string().trim().max(80).optional() }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status !== 'all') { params.push(q.status); where.push(`u.status = $${params.length}`); }
  if (q.search) { params.push(`%${q.search}%`); where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.department ILIKE $${params.length}
    OR EXISTS (SELECT 1 FROM salesman_districts sd WHERE sd.user_id = u.id AND sd.district ILIKE $${params.length}))`); }
  const { rows } = await pool.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.status, u.department, u.name`, params);
  res.json({ staff: rows });
});

adminStaffRouter.post('/', requirePermission('staff', 'edit'), async (req, res) => {
  const body = staffSchema.parse(req.body);
  assertWithinOwn(req.admin!, body.permissions, body.approvalLimit);
  if (body.districts?.length && body.department !== SALESMAN_DEPARTMENT) {
    throw new HttpError(400, 'validation_error', 'districts: Only salesmen are assigned districts');
  }
  const password = tempPassword();
  const hash = await bcrypt.hash(password, 12);
  const rows = await withTransaction(async (c) => {
    const r = await c.query(
      `INSERT INTO internal_users (name, email, password_hash, department, role_name, region, approval_limit, permissions, mfa_enabled,
                                   must_change_password, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,TRUE,$9) RETURNING id`,
      [body.name, body.email, hash, body.department, body.roleName, body.region, body.approvalLimit,
       JSON.stringify(body.permissions), req.admin!.id],
    );
    if (body.districts?.length) await setSalesmanDistricts(c, r.rows[0].id, body.districts);
    return r.rows;
  });
  await auditFromReq(req, { action: 'staff.create', entityType: 'internal_user', entityId: rows[0].id,
    metadata: { email: body.email, department: body.department, approvalLimit: body.approvalLimit, permissions: body.permissions, districts: body.districts } });
  const created = await pool.query(`${SELECT} WHERE u.id = $1`, [rows[0].id]);
  // The temporary password is returned exactly once; it must be changed at first sign-in.
  res.status(201).json({ staff: created.rows[0], temporaryPassword: password });
});

adminStaffRouter.patch('/:id', requirePermission('staff', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  if (id === req.admin!.id) throw new HttpError(403, 'forbidden', 'You cannot change your own role, permissions or limit');
  const body = staffSchema.omit({ email: true }).partial().parse(req.body);
  const before = await assertCanManage(req.admin!, id);
  assertWithinOwn(req.admin!, body.permissions ?? {}, body.approvalLimit ?? 0);
  const cols: Record<string, string> = { name: 'name', department: 'department', roleName: 'role_name', region: 'region', approvalLimit: 'approval_limit', permissions: 'permissions' };
  const keys = Object.keys(cols).filter((k) => (body as Record<string, unknown>)[k] !== undefined);
  if (!keys.length && body.districts === undefined) throw new HttpError(400, 'validation_error', 'No fields to update');
  await withTransaction(async (c) => {
    if (keys.length) {
      await c.query(
        `UPDATE internal_users SET ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
        [id, ...keys.map((k) => (k === 'permissions' ? JSON.stringify(body.permissions) : (body as Record<string, unknown>)[k]))],
      );
    }
    const dept = (await c.query(`SELECT department FROM internal_users WHERE id = $1`, [id])).rows[0].department;
    if (dept !== SALESMAN_DEPARTMENT) {
      if (body.districts?.length) throw new HttpError(400, 'validation_error', 'districts: Only salesmen are assigned districts');
      // No longer a salesman: their districts are released and those dealers follow the district again.
      if (before.department === SALESMAN_DEPARTMENT) await setSalesmanDistricts(c, id, []);
    } else if (body.districts !== undefined) {
      await setSalesmanDistricts(c, id, body.districts);
    }
  });
  await auditFromReq(req, { action: 'staff.update', entityType: 'internal_user', entityId: id,
    metadata: { fields: body.districts === undefined ? keys : [...keys, 'districts'], before: { approvalLimit: before.approval_limit, permissions: before.permissions },
      after: { approvalLimit: body.approvalLimit, permissions: body.permissions, districts: body.districts } } });
  res.json({ staff: (await pool.query(`${SELECT} WHERE u.id = $1`, [id])).rows[0] });
});

/** Disable / re-enable. Disabling signs the person out everywhere. The last active staff administrator cannot be disabled. */
adminStaffRouter.patch('/:id/status', requirePermission('staff', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(req.body);
  if (id === req.admin!.id) throw new HttpError(403, 'forbidden', 'You cannot disable your own account');
  await assertCanManage(req.admin!, id);
  await withTransaction(async (c) => {
    // Serialise status changes so two admins cannot disable each other at the same moment.
    await c.query(`SELECT pg_advisory_xact_lock(727011)`);
    const r = await c.query(`UPDATE internal_users SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id`, [id, status]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Staff member not found');
    const admins = await c.query(
      `SELECT COUNT(*)::int AS n FROM internal_users WHERE status = 'active' AND (permissions -> 'staff' ->> 'edit')::boolean IS TRUE`,
    );
    if (admins.rows[0].n === 0) throw new HttpError(409, 'last_admin', 'At least one active staff administrator must remain');
    if (status === 'disabled') await c.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE subject_id = $1 AND revoked_at IS NULL`, [id]);
  });
  await auditFromReq(req, { action: `staff.${status === 'active' ? 'enable' : 'disable'}`, entityType: 'internal_user', entityId: id });
  res.json({ staff: (await pool.query(`${SELECT} WHERE u.id = $1`, [id])).rows[0] });
});

/** Issues a one-time temporary password (shown once), forces a change at next sign-in and ends all sessions. */
adminStaffRouter.post('/:id/reset-password', requirePermission('staff', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  if (id === req.admin!.id) throw new HttpError(403, 'forbidden', 'Use "Change password" for your own account');
  await assertCanManage(req.admin!, id);
  const password = tempPassword();
  const r = await pool.query(
    `UPDATE internal_users SET password_hash = $2, must_change_password = TRUE, updated_at = NOW() WHERE id = $1 RETURNING id`,
    [id, await bcrypt.hash(password, 12)],
  );
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Staff member not found');
  await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE subject_id = $1 AND revoked_at IS NULL`, [id]);
  await auditFromReq(req, { action: 'staff.reset_password', entityType: 'internal_user', entityId: id });
  res.json({ temporaryPassword: password });
});

/** Mounted at /admin/me/password: any signed-in staff member changes their own password. */
export const changeOwnPassword = Router();
changeOwnPassword.post('/', async (req, res) => {
  const { currentPassword, newPassword } = z.object({
    currentPassword: z.string().max(200).optional(),
    newPassword: z.string().min(10, 'Use at least 10 characters').max(200)
      .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and at least one number'),
  }).parse(req.body);
  const { rows } = await pool.query(`SELECT password_hash, must_change_password FROM internal_users WHERE id = $1`, [req.admin!.id]);
  const hash = rows[0].password_hash as string;
  if (await bcrypt.compare(newPassword, hash)) throw new HttpError(400, 'validation_error', 'newPassword: Choose a different password');
  // After an administrator set a temporary password, signing in with it is the proof: the forced change does not
  // ask for it a second time (retyping 'Orion-…' was the usual cause of "Current password is incorrect").
  if (!rows[0].must_change_password) {
    const typed = currentPassword ?? '';
    const ok = (await bcrypt.compare(typed, hash)) || (typed.trim() !== typed && (await bcrypt.compare(typed.trim(), hash)));
    if (!ok) throw new HttpError(422, 'invalid_credentials', 'Current password is incorrect');
  }
  await pool.query(`UPDATE internal_users SET password_hash = $2, must_change_password = FALSE, updated_at = NOW() WHERE id = $1`,
    [req.admin!.id, await bcrypt.hash(newPassword, 12)]);
  await auditFromReq(req, { action: 'staff.change_own_password', entityType: 'internal_user', entityId: req.admin!.id });
  res.json({ ok: true });
});
