import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { readStored } from '../lib/storage.js';
import { assertDealerAccess, dealerScope, regionGuard, regionScope, requirePermission } from '../middleware/auth.js';
import { REGIONS } from './adminDealers.js';
import { movePoints } from '../services/wallet.js';

/** Module 9: Painters Directory. Painters are never hard-deleted (PRD §3.3). */
export const adminPaintersRouter = Router();
// Region-restricted staff see their region; salesmen only painters mapped to their dealers (404 otherwise).
adminPaintersRouter.param('id', regionGuard(
  `SELECT p.region, d.salesman_id FROM painters p LEFT JOIN dealers d ON d.id = p.mapped_dealer_id WHERE p.id = $1`));

const TZ = config.timezone;
const MONTH_START = `(date_trunc('month', NOW() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
const TODAY = `(NOW() AT TIME ZONE '${TZ}')::date`;

const phone = z.string().trim().transform((s) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((s) => /^[6-9]\d{9}$/.test(s), 'Enter a valid 10-digit Indian mobile number');
const optText = (max: number) => z.string().trim().max(max).nullish().or(z.literal('').transform(() => null));
export const KYC_DOC_TYPES = ['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence'] as const;

const painterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone,
  mappedDealerId: z.string().uuid(),
  city: z.string().trim().min(2).max(80),
  region: z.enum(REGIONS).optional(), // defaults to the dealer's region
  address: optText(500),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code').nullish().or(z.literal('').transform(() => null)),
  kycDocType: z.enum(KYC_DOC_TYPES).nullish(),
  kycDocNumber: z.string().trim().min(4).max(60).regex(/^[A-Za-z0-9 ]+$/, 'Letters and digits only').nullish().or(z.literal('').transform(() => null)),
  nomineeName: optText(120),
  nomineeRelation: optText(60),
  nomineePhone: phone.nullish().or(z.literal('').transform(() => null)),
  preferredLanguage: z.enum(['en', 'hi']).default('hi'),
});
const COLS: Record<string, string> = {
  name: 'name', phone: 'phone', mappedDealerId: 'mapped_dealer_id', city: 'city', region: 'region', address: 'address', pincode: 'pincode',
  kycDocType: 'kyc_doc_type', kycDocNumber: 'kyc_doc_number', nomineeName: 'nominee_name', nomineeRelation: 'nominee_relation',
  nomineePhone: 'nominee_phone', preferredLanguage: 'preferred_language',
};

/** KYC numbers are shown masked except on the detail view. */
const mask = (v: string | null) => (v ? `${'•'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : null);

const BASE = `
  SELECT p.id, p.name, p.phone, p.avatar_url AS "avatarUrl", p.kyc_status AS "kycStatus", p.kyc_doc_type AS "kycDocType",
         p.kyc_doc_number AS "kycDocNumber", p.kyc_rejection_reason AS "kycRejectionReason", p.kyc_verified_at AS "kycVerifiedAt",
         (p.kyc_doc_path IS NOT NULL) AS "kycDocUploaded", p.kyc_doc_uploaded_at AS "kycDocUploadedAt",
         kv.name AS "kycVerifiedBy", p.status, p.region, p.city, p.address, p.pincode,
         p.reward_points AS "rewardPoints", p.lifetime_cash_earned AS "lifetimeCashEarned", p.preferred_language AS "preferredLanguage",
         p.nominee_name AS "nomineeName", p.nominee_relation AS "nomineeRelation", p.nominee_phone AS "nomineePhone", p.created_at AS "createdAt",
         d.id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode", d.city AS "dealerCity",
         COALESCE(m.litres, 0) AS "monthlyLitres", COALESCE(m.scans, 0)::int AS "monthlyScans", COALESCE(m.cash, 0) AS "monthlyCash",
         m.last_scan AS "lastScanAt",
         kw.status AS "kawachStatus", kw.expiry_date AS "kawachExpiry"
  FROM painters p
  LEFT JOIN dealers d ON d.id = p.mapped_dealer_id
  LEFT JOIN internal_users kv ON kv.id = p.kyc_verified_by
  LEFT JOIN LATERAL (
    SELECT SUM(CASE WHEN pr.unit IN ('L', 'ML') THEN pr.pack_volume_litres ELSE 0 END) AS litres, COUNT(*) AS scans, SUM(s.cash_paid) AS cash,
           MAX(s.scanned_at) AS last_scan
    FROM qr_scans s JOIN qr_codes qc ON qc.id = s.qr_code_id JOIN products pr ON pr.id = qc.product_id
    WHERE s.painter_id = p.id AND s.status = 'valid' AND s.scanned_at >= ${MONTH_START}) m ON TRUE
  LEFT JOIN LATERAL (
    SELECT CASE WHEN k.status = 'active' AND k.expiry_date < ${TODAY} THEN 'expired' ELSE k.status::text END AS status, k.expiry_date
    FROM kawach_policies k WHERE k.painter_id = p.id AND k.status <> 'cancelled'
    ORDER BY CASE WHEN k.status IN ('pending_submission', 'submitted_to_insurer') THEN 0 ELSE 1 END, k.expiry_date DESC NULLS LAST LIMIT 1) kw ON TRUE`;

async function assertPhoneFree(phoneNo: string, exceptPainterId?: string) {
  const { rows } = await pool.query(
    `SELECT 'dealer' AS kind FROM dealers WHERE phone = $1
     UNION ALL SELECT 'painter' FROM painters WHERE phone = $1 AND id IS DISTINCT FROM $2`,
    [phoneNo, exceptPainterId ?? null],
  );
  if (rows[0]) throw new HttpError(409, 'duplicate', `This phone number is already registered to a ${rows[0].kind}.`);
}

async function dealerRegion(dealerId: string): Promise<string> {
  const { rows } = await pool.query(`SELECT region, status FROM dealers WHERE id = $1`, [dealerId]);
  if (!rows[0]) throw new HttpError(400, 'validation_error', 'mappedDealerId: Dealer not found');
  if (rows[0].status === 'archived') throw new HttpError(400, 'validation_error', 'mappedDealerId: Dealer is archived');
  return rows[0].region;
}

adminPaintersRouter.get('/', requirePermission('painters', 'view'), async (req, res) => {
  const q = z.object({
    search: z.string().trim().max(80).optional(),
    status: z.enum(['active', 'hold', 'archived', 'all']).default('all'),
    kyc: z.enum(['verified', 'pending', 'rejected', 'all']).default('all'),
    region: z.enum(REGIONS).optional(),
    dealerId: z.string().uuid().optional(),
    kawach: z.enum(['active', 'in_progress', 'none', 'expired', 'all']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(100),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (q.status === 'all') where.push(`p.status <> 'archived'`);
  else where.push(`p.status = ${add(q.status)}::account_status`);
  if (q.kyc !== 'all') where.push(`p.kyc_status = ${add(q.kyc)}::kyc_status`);
  const region = regionScope(req.admin) ?? q.region;
  if (region) where.push(`p.region = ${add(region)}`);
  if (q.dealerId) where.push(`p.mapped_dealer_id = ${add(q.dealerId)}`);
  const mine = dealerScope(req.admin, 'p.mapped_dealer_id', params); // salesmen: painters of their dealers only
  if (mine) where.push(mine);
  if (q.search) {
    const s = add(`%${q.search}%`);
    where.push(`(p.name ILIKE ${s} OR p.phone LIKE ${s} OR d.name ILIKE ${s})`);
  }
  if (q.kawach === 'active') where.push(`kw.status = 'active'`);
  if (q.kawach === 'expired') where.push(`kw.status = 'expired'`);
  if (q.kawach === 'in_progress') where.push(`kw.status IN ('pending_submission', 'submitted_to_insurer')`);
  if (q.kawach === 'none') where.push(`kw.status IS NULL`);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sumParams: unknown[] = [];
  const sumScope = dealerScope(req.admin, 'mapped_dealer_id', sumParams);

  const [list, total, summary] = await Promise.all([
    pool.query(`SELECT * FROM (${BASE} ${w}) x ORDER BY "monthlyLitres" DESC, name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize]),
    pool.query(`SELECT COUNT(*)::int AS n FROM (${BASE} ${w}) x`, params),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status <> 'archived')::int AS total,
              COUNT(*) FILTER (WHERE status = 'active')::int AS active,
              COUNT(*) FILTER (WHERE status = 'hold')::int AS hold,
              COUNT(*) FILTER (WHERE status <> 'archived' AND kyc_status = 'pending')::int AS "kycPending",
              COUNT(*) FILTER (WHERE status <> 'archived' AND kyc_status = 'rejected')::int AS "kycRejected",
              COALESCE(SUM(reward_points) FILTER (WHERE status <> 'archived'), 0)::bigint AS "pointsOutstanding"
       FROM painters ${sumScope ? `WHERE ${sumScope}` : ''}`,
      sumParams,
    ),
  ]);
  res.json({
    painters: list.rows.map((r) => ({ ...r, kycDocNumber: mask(r.kycDocNumber) })),
    total: total.rows[0].n,
    page: q.page,
    pageSize: q.pageSize,
    summary: { ...summary.rows[0], pointsOutstanding: Number(summary.rows[0].pointsOutstanding) },
    kycDocTypes: KYC_DOC_TYPES,
  });
});

/** Dealer picker for enrolment (so painter staff do not need dealer-module access). */
adminPaintersRouter.get('/dealer-options', requirePermission('painters', 'view'), async (req, res) => {
  const params: unknown[] = [];
  const mine = dealerScope(req.admin, 'id', params);
  const { rows } = await pool.query(`SELECT id, name, code, city, region FROM dealers WHERE status = 'active' ${mine ? `AND ${mine}` : ''} ORDER BY name`, params);
  res.json({ dealers: rows });
});

adminPaintersRouter.get('/:id', requirePermission('painters', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const p = await pool.query(`${BASE} WHERE p.id = $1`, [id]);
  if (!p.rows[0]) throw new HttpError(404, 'not_found', 'Painter not found');
  const [wallet, scans, orders, kawach] = await Promise.all([
    pool.query(`SELECT id, type, points_delta AS "pointsDelta", balance_after AS "balanceAfter", description, created_at AS "createdAt"
                FROM wallet_transactions WHERE painter_id = $1 ORDER BY created_at DESC, id LIMIT 100`, [id]),
    pool.query(`SELECT s.id, s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason", s.cash_paid AS "cashPaid",
                       s.points_earned AS points, s.scanned_at AS "scannedAt", d.name AS "dealerName", pr.name AS product, pr.pack_size AS "packSize"
                FROM qr_scans s JOIN dealers d ON d.id = s.dealer_id
                LEFT JOIN qr_codes qc ON qc.id = s.qr_code_id LEFT JOIN products pr ON pr.id = qc.product_id
                WHERE s.painter_id = $1 ORDER BY s.scanned_at DESC LIMIT 50`, [id]),
    pool.query(`SELECT id, order_number AS "orderNumber", status, total_points AS "totalPoints", created_at AS "createdAt"
                FROM reward_orders WHERE painter_id = $1 ORDER BY created_at DESC LIMIT 50`, [id]),
    pool.query(`SELECT id, status, policy_number AS "policyNumber", card_member_id AS "cardMemberId", request_date AS "requestDate",
                       issued_date AS "issuedDate", expiry_date AS "expiryDate", annual_points_cost AS "annualPointsCost"
                FROM kawach_policies WHERE painter_id = $1 ORDER BY request_date DESC`, [id]),
  ]);
  const painter = p.rows[0];
  // The full KYC number is only for staff who can act on KYC.
  if (!req.admin!.permissions.painters?.approve) painter.kycDocNumber = mask(painter.kycDocNumber);
  res.json({ painter, wallet: wallet.rows, scans: scans.rows, orders: orders.rows, kawach: kawach.rows });
});

adminPaintersRouter.post('/', requirePermission('painters', 'edit'), async (req, res) => {
  const body = painterSchema.parse(req.body);
  await assertDealerAccess(req.admin, body.mappedDealerId, 'mappedDealerId: Dealer not found');
  await assertPhoneFree(body.phone);
  const region = body.region ?? (await dealerRegion(body.mappedDealerId));
  if (body.region) await dealerRegion(body.mappedDealerId);
  const data: Record<string, unknown> = { ...body, region };
  const keys = Object.keys(COLS).filter((k) => data[k] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO painters (${keys.map((k) => COLS[k]).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    keys.map((k) => data[k] ?? null),
  );
  await auditFromReq(req, { action: 'painter.enroll', entityType: 'painter', entityId: rows[0].id, metadata: { dealerId: body.mappedDealerId } });
  const created = await pool.query(`${BASE} WHERE p.id = $1`, [rows[0].id]);
  res.status(201).json({ painter: created.rows[0] });
});

adminPaintersRouter.patch('/:id', requirePermission('painters', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = painterSchema.partial().parse(req.body);
  if (body.phone) await assertPhoneFree(body.phone, id);
  if (body.mappedDealerId) {
    await assertDealerAccess(req.admin, body.mappedDealerId, 'mappedDealerId: Dealer not found');
    const r = await dealerRegion(body.mappedDealerId);
    if (!body.region) body.region = r as (typeof REGIONS)[number];
  }
  const data = body as Record<string, unknown>;
  const keys = Object.keys(COLS).filter((k) => data[k] !== undefined && (k in req.body || k === 'region'));
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  const cur = await pool.query(`SELECT kyc_doc_type, kyc_doc_number FROM painters WHERE id = $1`, [id]);
  // Changing the KYC document sends the painter back to pending verification.
  const docChanged = Boolean(cur.rows[0]) &&
    ((keys.includes('kycDocType') && (data.kycDocType ?? null) !== cur.rows[0].kyc_doc_type) ||
     (keys.includes('kycDocNumber') && (data.kycDocNumber ?? null) !== cur.rows[0].kyc_doc_number));
  const r = await pool.query(
    `UPDATE painters SET ${keys.map((k, i) => `${COLS[k]} = $${i + 2}`).join(', ')}
       ${docChanged ? `, kyc_status = 'pending', kyc_verified_by = NULL, kyc_verified_at = NULL, kyc_rejection_reason = NULL` : ''}
     WHERE id = $1 AND status <> 'archived'`,
    [id, ...keys.map((k) => data[k] ?? null)],
  );
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Painter not found or archived');
  await auditFromReq(req, { action: 'painter.update', entityType: 'painter', entityId: id, metadata: { fields: keys } });
  const updated = await pool.query(`${BASE} WHERE p.id = $1`, [id]);
  res.json({ painter: updated.rows[0] });
});

/** The KYC document photo/PDF the dealer uploaded; only staff who can verify KYC may open it (PRD §8.4). */
adminPaintersRouter.get('/:id/kyc-document', requirePermission('painters', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`SELECT kyc_doc_path FROM painters WHERE id = $1`, [id]);
  if (!rows[0]?.kyc_doc_path) throw new HttpError(404, 'not_found', 'No KYC document uploaded');
  const key = rows[0].kyc_doc_path as string;
  const data = await readStored(key);
  const type = key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.png') ? 'image/png' : key.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  await auditFromReq(req, { action: 'painter.kyc_document_view', entityType: 'painter', entityId: id });
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
});

adminPaintersRouter.patch('/:id/kyc', requirePermission('painters', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({ kycStatus: z.enum(['verified', 'rejected', 'pending']), reason: z.string().trim().min(3).max(500).optional() }).parse(req.body);
  if (body.kycStatus === 'rejected' && !body.reason) throw new HttpError(400, 'validation_error', 'reason: Give a reason for rejecting KYC');
  const cur = await pool.query(`SELECT kyc_status, kyc_doc_number, status FROM painters WHERE id = $1`, [id]);
  if (!cur.rows[0] || cur.rows[0].status === 'archived') throw new HttpError(404, 'not_found', 'Painter not found or archived');
  if (body.kycStatus === 'verified' && !cur.rows[0].kyc_doc_number) {
    throw new HttpError(422, 'kyc_incomplete', 'Add the KYC document type and number before verifying');
  }
  await pool.query(
    `UPDATE painters SET kyc_status = $2::kyc_status, kyc_rejection_reason = $3,
       kyc_verified_by = CASE WHEN $2::text = 'verified' THEN $4::uuid ELSE NULL END,
       kyc_verified_at = CASE WHEN $2::text = 'verified' THEN NOW() ELSE NULL END
     WHERE id = $1`,
    [id, body.kycStatus, body.kycStatus === 'rejected' ? body.reason : null, req.admin!.id],
  );
  await auditFromReq(req, { action: 'painter.kyc', entityType: 'painter', entityId: id, metadata: { from: cur.rows[0].kyc_status, to: body.kycStatus, reason: body.reason } });
  const updated = await pool.query(`${BASE} WHERE p.id = $1`, [id]);
  res.json({ painter: updated.rows[0] });
});

adminPaintersRouter.patch('/:id/status', requirePermission('painters', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { status, reason } = z.object({ status: z.enum(['active', 'hold', 'archived']), reason: z.string().trim().max(500).optional() }).parse(req.body);
  const { rows } = await pool.query(
    `WITH old AS (SELECT status FROM painters WHERE id = $1) UPDATE painters SET status = $2 WHERE id = $1 RETURNING (SELECT status FROM old) AS previous`,
    [id, status],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Painter not found');
  await auditFromReq(req, { action: 'painter.status', entityType: 'painter', entityId: id, metadata: { from: rows[0].previous, to: status, reason } });
  const updated = await pool.query(`${BASE} WHERE p.id = $1`, [id]);
  res.json({ painter: updated.rows[0] });
});

/** HQ bonus or correction to a painter's reward points, always with a reason on the statement. */
adminPaintersRouter.post('/:id/points', requirePermission('painters', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    type: z.enum(['admin_bonus', 'admin_adjustment']),
    points: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, 'Points cannot be zero'),
    reason: z.string().trim().min(3).max(200),
  }).parse(req.body);
  if (body.type === 'admin_bonus' && body.points < 0) throw new HttpError(400, 'validation_error', 'points: A bonus must be positive');
  const balance = await withTransaction(async (c) => {
    const p = await c.query(`SELECT status FROM painters WHERE id = $1 FOR UPDATE`, [id]);
    if (!p.rows[0] || p.rows[0].status === 'archived') throw new HttpError(404, 'not_found', 'Painter not found or archived');
    return movePoints(c, { painterId: id, delta: body.points, type: body.type,
      description: `${body.type === 'admin_bonus' ? 'HQ bonus' : 'HQ adjustment'} · ${body.reason}` });
  });
  await auditFromReq(req, { action: `painter.${body.type}`, entityType: 'painter', entityId: id, metadata: { points: body.points, reason: body.reason } });
  res.json({ balance });
});
