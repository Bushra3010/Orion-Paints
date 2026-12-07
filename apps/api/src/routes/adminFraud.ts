import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { dealerScope, regionGuard, regionScope, requirePermission } from '../middleware/auth.js';

/** Module 12: Fraud & Risk Management Center. */
export const adminFraudRouter = Router();
// Salesmen only see alerts on their own dealers (404 otherwise); region staff are checked in the handlers.
adminFraudRouter.param('id', regionGuard(`SELECT d.salesman_id FROM fraud_alerts f LEFT JOIN dealers d ON d.id = f.dealer_id WHERE f.id = $1`));

export const ALERT_TYPES = ['duplicate_attempt', 'velocity_spike', 'geo_mismatch', 'blocked_batch', 'unauthorized_dealer'] as const;

const SELECT = `
  SELECT f.id, f.type, f.severity_num AS severity, f.target_entity AS "targetEntity", f.details, f.status,
         f.resolution, f.action_taken AS "actionTaken", f.notes, f.created_at AS "createdAt", f.resolved_at AS "resolvedAt",
         u.name AS "resolvedBy",
         d.id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode", d.city AS "dealerCity", d.region AS "dealerRegion", d.status AS "dealerStatus",
         p.id AS "painterId", p.name AS "painterName", p.phone AS "painterPhone", p.status AS "painterStatus",
         qc.id AS "qrCodeId", qc.status AS "qrStatus", qb.id AS "batchId", qb.batch_number AS "batchNumber", qb.status AS "batchStatus"
  FROM fraud_alerts f
  LEFT JOIN dealers d ON d.id = f.dealer_id
  LEFT JOIN painters p ON p.id = f.painter_id
  LEFT JOIN internal_users u ON u.id = f.resolved_by
  -- The target is the coupon serial for scan-level alerts; resolve it to the QR and its batch when it is one.
  LEFT JOIN qr_codes qc ON qc.serial_number = f.target_entity
  LEFT JOIN qr_batches qb ON qb.id = qc.batch_id`;

adminFraudRouter.get('/', requirePermission('fraud', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum(['investigating', 'resolved', 'dismissed', 'all']).default('investigating'),
    type: z.enum(ALERT_TYPES).optional(),
    minSeverity: z.coerce.number().int().min(0).max(100).optional(),
    search: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(100),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (q.status !== 'all') where.push(`f.status = ${add(q.status)}`);
  if (q.type) where.push(`f.type = ${add(q.type)}`);
  if (q.minSeverity !== undefined) where.push(`f.severity_num >= ${add(q.minSeverity)}`);
  if (q.search) {
    const s = add(`%${q.search}%`);
    where.push(`(f.target_entity ILIKE ${s} OR d.name ILIKE ${s} OR d.code ILIKE ${s} OR p.name ILIKE ${s} OR p.phone LIKE ${s})`);
  }
  const region = regionScope(req.admin);
  if (region) where.push(`d.region = ${add(region)}`);
  const mine = dealerScope(req.admin, 'f.dealer_id', params);
  if (mine) where.push(mine);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sumParams: unknown[] = [];
  const sumWhere = [region ? `d.region = $${sumParams.push(region)}` : '', dealerScope(req.admin, 'f.dealer_id', sumParams) ?? ''].filter(Boolean);
  const regionOnly = sumWhere.length ? `WHERE ${sumWhere.join(' AND ')}` : '';
  const [list, total, summary] = await Promise.all([
    pool.query(`${SELECT} ${w} ORDER BY f.severity_num DESC, f.created_at DESC LIMIT ${add(q.pageSize)} OFFSET ${add((q.page - 1) * q.pageSize)}`, params),
    pool.query(`SELECT COUNT(*)::int AS n FROM fraud_alerts f LEFT JOIN dealers d ON d.id = f.dealer_id LEFT JOIN painters p ON p.id = f.painter_id ${w}`,
      params.slice(0, params.length - 2)),
    pool.query(
      `SELECT f.type, f.status, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE f.severity_num >= 80)::int AS high,
              MAX(f.created_at) AS latest
       FROM fraud_alerts f LEFT JOIN dealers d ON d.id = f.dealer_id ${regionOnly} GROUP BY f.type, f.status`,
      sumParams,
    ),
  ]);
  res.json({ alerts: list.rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize, summary: summary.rows, types: ALERT_TYPES });
});

/** One alert with the evidence needed to decide: the dealer's recent scans and other alerts on the same dealer or painter. */
adminFraudRouter.get('/:id', requirePermission('fraud', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`${SELECT} WHERE f.id = $1`, [id]);
  const alert = rows[0];
  if (!alert) throw new HttpError(404, 'not_found', 'Alert not found');
  const region = regionScope(req.admin);
  if (region && alert.dealerRegion && alert.dealerRegion !== region) throw new HttpError(404, 'not_found', 'Alert not found');
  const [scans, related] = await Promise.all([
    alert.dealerId
      ? pool.query(
        `SELECT s.id, s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason", s.cash_paid AS "cashPaid",
                s.device_fingerprint AS device, s.latitude, s.longitude, s.scanned_at AS "scannedAt", p.name AS "painterName"
         FROM qr_scans s LEFT JOIN painters p ON p.id = s.painter_id
         WHERE s.dealer_id = $1 AND s.scanned_at BETWEEN $2::timestamptz - INTERVAL '2 hours' AND $2::timestamptz + INTERVAL '2 hours'
         ORDER BY s.scanned_at DESC LIMIT 50`,
        [alert.dealerId, alert.createdAt],
      )
      : { rows: [] },
    pool.query(
      `SELECT id, type, severity_num AS severity, status, target_entity AS "targetEntity", created_at AS "createdAt"
       FROM fraud_alerts WHERE id <> $1 AND ((dealer_id IS NOT NULL AND dealer_id = $2) OR (painter_id IS NOT NULL AND painter_id = $3))
       ORDER BY created_at DESC LIMIT 20`,
      [id, alert.dealerId, alert.painterId],
    ),
  ]);
  res.json({ alert, scansAround: scans.rows, related: related.rows });
});

/** Investigate / resolve / dismiss, with an optional case note. */
adminFraudRouter.patch('/:id', requirePermission('fraud', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    status: z.enum(['investigating', 'resolved', 'dismissed']),
    note: z.string().trim().min(3).max(1000).optional(),
  }).parse(req.body);
  if (body.status !== 'investigating' && !body.note) throw new HttpError(400, 'validation_error', 'note: Add a note explaining the outcome');
  const r = await pool.query(
    `UPDATE fraud_alerts SET status = $2::text, resolution = CASE WHEN $2::text = 'investigating' THEN NULL ELSE $2::text END,
       notes = COALESCE($3::text, notes), resolved_by = CASE WHEN $2::text = 'investigating' THEN NULL ELSE $4::uuid END,
       resolved_at = CASE WHEN $2::text = 'investigating' THEN NULL ELSE NOW() END, updated_at = NOW()
     WHERE id = $1 RETURNING id`,
    [id, body.status, body.note ?? null, req.admin!.id],
  );
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Alert not found');
  await auditFromReq(req, { action: `fraud.${body.status}`, entityType: 'fraud_alert', entityId: id, metadata: { note: body.note } });
  res.json({ alert: (await pool.query(`${SELECT} WHERE f.id = $1`, [id])).rows[0] });
});

/**
 * One-click block (PRD Module 12): blocks the QR, its batch, the dealer (hold) or the painter (hold), then closes
 * the alert as "blocked". Each target needs the same permission its own screen does.
 */
adminFraudRouter.post('/:id/block', requirePermission('fraud', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { target, note } = z.object({
    target: z.enum(['qr', 'batch', 'dealer', 'painter']),
    note: z.string().trim().min(3).max(1000),
  }).parse(req.body);
  const need = { qr: ['qrBatches', 'edit'], batch: ['qrBatches', 'edit'], dealer: ['dealers', 'approve'], painter: ['painters', 'approve'] } as const;
  const [mod, act] = need[target];
  if (!req.admin!.permissions[mod]?.[act]) throw new HttpError(403, 'forbidden', `Requires permission ${mod}.${act} to block a ${target}`);

  const action = await withTransaction(async (c) => {
    const { rows } = await c.query(`${SELECT} WHERE f.id = $1 FOR UPDATE OF f`, [id]);
    const a = rows[0];
    if (!a) throw new HttpError(404, 'not_found', 'Alert not found');
    const region = regionScope(req.admin);
    if (region && a.dealerRegion && a.dealerRegion !== region) throw new HttpError(404, 'not_found', 'Alert not found');
    let done: string;
    if (target === 'qr') {
      if (!a.qrCodeId) throw new HttpError(422, 'no_target', 'This alert is not linked to a QR code');
      // A redeemed coupon stays redeemed (it is accounting history); only unredeemed codes can be blocked.
      const r = await c.query(`UPDATE qr_codes SET status = 'blocked' WHERE id = $1 AND status = 'active'`, [a.qrCodeId]);
      done = r.rowCount ? `QR ${a.targetEntity} blocked` : `QR ${a.targetEntity} was already ${a.qrStatus}; no change`;
    } else if (target === 'batch') {
      if (!a.batchId) throw new HttpError(422, 'no_target', 'This alert is not linked to a QR batch');
      await c.query(`UPDATE qr_batches SET status = 'blocked' WHERE id = $1`, [a.batchId]);
      done = `Batch ${a.batchNumber} blocked`;
    } else if (target === 'dealer') {
      if (!a.dealerId) throw new HttpError(422, 'no_target', 'This alert is not linked to a dealer');
      await c.query(`UPDATE dealers SET status = 'hold' WHERE id = $1 AND status = 'active'`, [a.dealerId]);
      done = `Dealer ${a.dealerCode} put on hold`;
    } else {
      if (!a.painterId) throw new HttpError(422, 'no_target', 'This alert is not linked to a painter');
      await c.query(`UPDATE painters SET status = 'hold' WHERE id = $1 AND status = 'active'`, [a.painterId]);
      done = `Painter ${a.painterName} put on hold`;
    }
    await c.query(
      `UPDATE fraud_alerts SET status = 'resolved', resolution = 'blocked', action_taken = $2, notes = $3, resolved_by = $4,
         resolved_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [id, done, note, req.admin!.id],
    );
    return done;
  });
  await auditFromReq(req, { action: `fraud.block_${target}`, entityType: 'fraud_alert', entityId: id, metadata: { action, note } });
  res.json({ alert: (await pool.query(`${SELECT} WHERE f.id = $1`, [id])).rows[0], action });
});
