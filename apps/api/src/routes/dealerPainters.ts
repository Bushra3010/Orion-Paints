import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { currentMonth, MONTH_RE } from '../lib/periods.js';
import { imageExt, isPdf, removeStored, saveFile, singleUpload } from '../lib/storage.js';
import { KYC_DOC_TYPES } from './adminPainters.js';

/** Dealer app: dashboard (PRD 4.2 #1), painter management hub (#3) and painter performance analytics (#6). */
export const dealerPaintersRouter = Router();

const TZ = config.timezone;
const MONTH_START = `(date_trunc('month', NOW() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
const phone = z.string().trim().transform((s) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((s) => /^[6-9]\d{9}$/.test(s), 'Enter a valid 10-digit mobile number');
const optText = (max: number) => z.string().trim().max(max).nullish().or(z.literal('').transform(() => null));

const dealerAudit = (req: { dealer?: { id: string }; ip?: string }, action: string, entityId: string, metadata?: unknown) =>
  audit({ actorId: req.dealer!.id, actorRole: 'dealer', action, entityType: 'painter', entityId, ip: req.ip ?? null, metadata });

dealerPaintersRouter.get('/dashboard', async (req, res) => {
  const id = req.dealer!.id;
  const month = currentMonth();
  const [counts, scans, cn, topPainters, topSkus, orders] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status <> 'archived')::int AS total,
              COUNT(*) FILTER (WHERE status = 'active' AND kyc_status = 'verified')::int AS active,
              COUNT(*) FILTER (WHERE status <> 'archived' AND kyc_status = 'pending')::int AS "kycPending",
              COUNT(*) FILTER (WHERE status = 'hold')::int AS "onHold"
       FROM painters WHERE mapped_dealer_id = $1`,
      [id],
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'valid')::int AS valid, COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
              COALESCE(SUM(cash_paid) FILTER (WHERE status = 'valid'), 0) AS cash
       FROM qr_scans WHERE dealer_id = $1 AND scanned_at >= ${MONTH_START}`,
      [id],
    ),
    // Daily CNs: the month's total, with the latest day's CN number and status.
    pool.query(`SELECT (ARRAY_AGG(cn_number ORDER BY cn_date DESC))[1] AS "cnNumber", (ARRAY_AGG(status ORDER BY cn_date DESC))[1] AS status,
                       SUM(total_coupon_cash_value + adjustments) AS amount, COUNT(*)::int AS days
                FROM dealer_credit_notes WHERE dealer_id = $1 AND reconciliation_month = $2 HAVING COUNT(*) > 0`, [id, month]),
    pool.query(
      `SELECT p.id, p.name, COUNT(*)::int AS scans, COALESCE(SUM(CASE WHEN pr.unit IN ('L', 'ML') THEN pr.pack_volume_litres END), 0) AS litres
       FROM qr_scans s JOIN painters p ON p.id = s.painter_id JOIN qr_codes qc ON qc.id = s.qr_code_id JOIN products pr ON pr.id = qc.product_id
       WHERE s.dealer_id = $1 AND s.status = 'valid' AND s.scanned_at >= ${MONTH_START}
       GROUP BY p.id ORDER BY litres DESC, scans DESC LIMIT 5`,
      [id],
    ),
    pool.query(
      `SELECT pr.sku, pr.name, pr.pack_size AS "packSize", COUNT(*)::int AS scans
       FROM qr_scans s JOIN qr_codes qc ON qc.id = s.qr_code_id JOIN products pr ON pr.id = qc.product_id
       WHERE s.dealer_id = $1 AND s.status = 'valid' AND s.scanned_at >= ${MONTH_START}
       GROUP BY pr.id ORDER BY scans DESC LIMIT 5`,
      [id],
    ),
    pool.query(
      `SELECT id, order_number AS "orderNumber", status, grand_total AS "grandTotal", dispatch_docket AS "dispatchDocket", created_at AS "createdAt"
       FROM factory_orders WHERE dealer_id = $1 AND status IN ('backorder', 'submitted', 'processing', 'dispatched') ORDER BY created_at DESC LIMIT 5`,
      [id],
    ),
  ]);
  const d = await pool.query(`SELECT name, code, city, status, credit_limit AS "creditLimit", credit_available AS "creditAvailable" FROM dealers WHERE id = $1`, [id]);
  res.json({
    dealer: d.rows[0],
    month,
    painters: counts.rows[0],
    scans: { valid: scans.rows[0].valid, rejected: scans.rows[0].rejected, cashLiability: Number(scans.rows[0].cash) },
    creditNote: cn.rows[0] ?? { cnNumber: null, status: 'draft', amount: 0 },
    topPainters: topPainters.rows,
    topSkus: topSkus.rows,
    activeOrders: orders.rows,
  });
});

const PAINTER_COLS = `p.id, p.name, p.phone, p.city, p.status, p.kyc_status AS "kycStatus", p.kyc_doc_type AS "kycDocType",
  CASE WHEN p.kyc_doc_number IS NULL THEN NULL ELSE repeat('•', GREATEST(0, length(p.kyc_doc_number) - 4)) || right(p.kyc_doc_number, 4) END AS "kycDocNumber",
  (p.kyc_doc_path IS NOT NULL) AS "kycDocUploaded", p.kyc_rejection_reason AS "kycRejectionReason",
  p.nominee_name AS "nomineeName", p.nominee_relation AS "nomineeRelation", p.nominee_phone AS "nomineePhone",
  p.reward_points AS "rewardPoints", p.created_at AS "createdAt"`;

async function ownPainter(dealerId: string, painterId: string) {
  const { rows } = await pool.query(`SELECT ${PAINTER_COLS}, p.kyc_doc_number AS raw_doc, p.kyc_doc_path FROM painters p
                                     WHERE p.id = $1 AND p.mapped_dealer_id = $2 AND p.status <> 'archived'`, [painterId, dealerId]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Painter not found');
  return rows[0];
}

const painterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone,
  city: z.string().trim().min(2).max(80),
  kycDocType: z.enum(KYC_DOC_TYPES).nullish(),
  kycDocNumber: z.string().trim().min(4).max(60).regex(/^[A-Za-z0-9 ]+$/, 'Letters and digits only').nullish().or(z.literal('').transform(() => null)),
  nomineeName: optText(120),
  nomineeRelation: optText(60),
  nomineePhone: phone.nullish().or(z.literal('').transform(() => null)),
});

dealerPaintersRouter.get('/painters/:id', async (req, res) => {
  const p = await ownPainter(req.dealer!.id, z.string().uuid().parse(req.params.id));
  delete p.raw_doc;
  delete p.kyc_doc_path;
  res.json({ painter: p });
});

/** "+ Add New Painter": mapped to this dealer, KYC pending until HQ verifies the document. */
dealerPaintersRouter.post('/painters', async (req, res) => {
  if (req.dealer!.status !== 'active') throw new HttpError(403, 'dealer_on_hold', 'Your dealer account is on hold.');
  const body = painterSchema.parse(req.body);
  const taken = await pool.query(`SELECT 1 FROM dealers WHERE phone = $1 UNION ALL SELECT 1 FROM painters WHERE phone = $1`, [body.phone]);
  if (taken.rows[0]) throw new HttpError(409, 'duplicate', 'This mobile number is already registered with Orion.');
  const { rows } = await pool.query(
    `INSERT INTO painters (name, phone, city, region, mapped_dealer_id, created_by_dealer, kyc_doc_type, kyc_doc_number,
                           nominee_name, nominee_relation, nominee_phone)
     VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [body.name, body.phone, body.city, req.dealer!.region, req.dealer!.id, body.kycDocNumber ? body.kycDocType ?? null : null,
     body.kycDocNumber ?? null, body.nomineeName ?? null, body.nomineeRelation ?? null, body.nomineePhone ?? null],
  );
  await dealerAudit(req, 'painter.enroll_by_dealer', rows[0].id);
  const p = await ownPainter(req.dealer!.id, rows[0].id);
  delete p.raw_doc;
  delete p.kyc_doc_path;
  res.status(201).json({ painter: p });
});

/** Edit profile. Changing the KYC document sends it back to HQ for verification. Phone changes go through HQ. */
dealerPaintersRouter.patch('/painters/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const cur = await ownPainter(req.dealer!.id, id);
  const body = painterSchema.omit({ phone: true }).partial().parse(req.body);
  const cols: Record<string, string> = { name: 'name', city: 'city', kycDocType: 'kyc_doc_type', kycDocNumber: 'kyc_doc_number',
    nomineeName: 'nominee_name', nomineeRelation: 'nominee_relation', nomineePhone: 'nominee_phone' };
  const data = body as Record<string, unknown>;
  const keys = Object.keys(cols).filter((k) => k in req.body && data[k] !== undefined);
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  const docChanged = (keys.includes('kycDocNumber') && (data.kycDocNumber ?? null) !== cur.raw_doc)
    || (keys.includes('kycDocType') && (data.kycDocType ?? null) !== cur.kycDocType);
  await pool.query(
    `UPDATE painters SET ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ')}
       ${docChanged ? `, kyc_status = 'pending', kyc_verified_by = NULL, kyc_verified_at = NULL, kyc_rejection_reason = NULL` : ''}
     WHERE id = $1`,
    [id, ...keys.map((k) => data[k] ?? null)],
  );
  await dealerAudit(req, 'painter.update_by_dealer', id, { fields: keys });
  const p = await ownPainter(req.dealer!.id, id);
  delete p.raw_doc;
  delete p.kyc_doc_path;
  res.json({ painter: p });
});

/** Active / Hold toggle (no delete from the dealer app; archiving is an HQ action). */
dealerPaintersRouter.patch('/painters/:id/status', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await ownPainter(req.dealer!.id, id);
  const { status } = z.object({ status: z.enum(['active', 'hold']) }).parse(req.body);
  await pool.query(`UPDATE painters SET status = $2 WHERE id = $1`, [id, status]);
  await dealerAudit(req, `painter.${status}_by_dealer`, id);
  res.json({ ok: true, status });
});

/** KYC document photo or PDF (up to 5 MB), stored privately; HQ verifies it in the Painters Directory. */
dealerPaintersRouter.post('/painters/:id/kyc-document', singleUpload('document', 5 * 1024 * 1024), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const cur = await ownPainter(req.dealer!.id, id);
  const file = req.file;
  if (!file) throw new HttpError(400, 'validation_error', 'document: Choose a photo or PDF of the KYC document');
  const ext = isPdf(file.buffer) ? '.pdf' : imageExt(file.buffer);
  if (!ext) throw new HttpError(415, 'unsupported_file', 'Upload a JPEG, PNG, WebP photo or a PDF');
  const key = await saveFile('kyc', ext, file.buffer);
  await pool.query(
    `UPDATE painters SET kyc_doc_path = $2, kyc_doc_uploaded_at = NOW(),
       kyc_status = CASE WHEN kyc_status = 'rejected' THEN 'pending' ELSE kyc_status END, kyc_rejection_reason = NULL
     WHERE id = $1`,
    [id, key],
  );
  await removeStored(cur.kyc_doc_path);
  await dealerAudit(req, 'painter.kyc_document', id, { bytes: file.size });
  res.json({ ok: true });
});

/** Painter performance: ranking by litres and scans for a month, plus painters with no scan in 30 days. */
dealerPaintersRouter.get('/leaderboard', async (req, res) => {
  const month = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query).month ?? currentMonth();
  const [ranking, inactive] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.phone, p.status, p.kyc_status AS "kycStatus",
              COUNT(s.id) FILTER (WHERE s.status = 'valid')::int AS scans,
              COALESCE(SUM(CASE WHEN s.status = 'valid' AND pr.unit IN ('L', 'ML') THEN pr.pack_volume_litres END), 0) AS litres,
              COALESCE(SUM(s.points_earned) FILTER (WHERE s.status = 'valid'), 0)::int AS points,
              COALESCE(SUM(s.cash_paid) FILTER (WHERE s.status = 'valid'), 0) AS cash
       FROM painters p
       LEFT JOIN qr_scans s ON s.painter_id = p.id AND s.dealer_id = p.mapped_dealer_id
         AND to_char(s.scanned_at AT TIME ZONE '${TZ}', 'YYYY-MM') = $2
       LEFT JOIN qr_codes qc ON qc.id = s.qr_code_id LEFT JOIN products pr ON pr.id = qc.product_id
       WHERE p.mapped_dealer_id = $1 AND p.status <> 'archived'
       GROUP BY p.id ORDER BY litres DESC, scans DESC, p.name`,
      [req.dealer!.id, month],
    ),
    pool.query(
      `SELECT p.id, p.name, p.phone, MAX(s.scanned_at) AS "lastScanAt"
       FROM painters p LEFT JOIN qr_scans s ON s.painter_id = p.id AND s.status = 'valid'
       WHERE p.mapped_dealer_id = $1 AND p.status = 'active'
       GROUP BY p.id HAVING MAX(s.scanned_at) IS NULL OR MAX(s.scanned_at) < NOW() - INTERVAL '30 days'
       ORDER BY MAX(s.scanned_at) NULLS FIRST`,
      [req.dealer!.id],
    ),
  ]);
  res.json({ month, ranking: ranking.rows.map((r, i) => ({ rank: i + 1, ...r })), inactive: inactive.rows });
});
