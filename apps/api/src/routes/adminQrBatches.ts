import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { makeToken } from '../lib/qrToken.js';
import { dealerScope, requirePermission } from '../middleware/auth.js';

export const adminQrBatchesRouter = Router();
export const adminQrCodesRouter = Router();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const code = (max: number) => z.string().trim().min(1).max(max).regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and hyphens only').toUpperCase();

const createSchema = z.object({
  productId: z.string().uuid(),
  batchNumber: code(24),
  totalQrCount: z.number().int().positive().max(config.qr.maxBatchSize),
  cashValuePerQr: z.number().nonnegative().max(99_999).multipleOf(0.01).optional(),
  pointsPerQr: z.number().int().nonnegative().max(1_000_000).optional(),
  mfgDate: isoDate,
  expDate: isoDate,
  region: z.string().trim().min(1).max(100).default('All India'),
  campaign: z.string().trim().max(120).nullish(),
  prefix: code(24).optional(),
  notes: z.string().max(2000).nullish(),
});

const BATCH_SELECT = `SELECT b.id, b.batch_number AS "batchNumber", b.product_id AS "productId", p.sku, p.name AS "productName",
  p.pack_size AS "packSize", b.total_qr_count AS "totalQrCount", b.redeemed_count AS "redeemedCount",
  b.cash_value_per_qr AS "cashValuePerQr", b.points_per_qr AS "pointsPerQr",
  (b.total_qr_count * b.cash_value_per_qr) AS "totalCashLiability", (b.total_qr_count::bigint * b.points_per_qr) AS "totalPoints",
  b.mfg_date AS "mfgDate", b.exp_date AS "expDate", b.region, b.campaign, b.prefix, b.status, b.notes, b.created_at AS "createdAt"
  FROM qr_batches b JOIN products p ON p.id = b.product_id`;

adminQrBatchesRouter.get('/', requirePermission('qrBatches', 'view'), async (_req, res) => {
  const { rows } = await pool.query(`${BATCH_SELECT} ORDER BY b.created_at DESC`);
  res.json({ batches: rows });
});

adminQrBatchesRouter.get('/:id', requirePermission('qrBatches', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`${BATCH_SELECT} WHERE b.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Batch not found');
  res.json({ batch: rows[0] });
});

adminQrBatchesRouter.post('/', requirePermission('qrBatches', 'edit'), async (req, res) => {
  const body = createSchema.parse(req.body);
  if (body.expDate <= body.mfgDate) throw new HttpError(400, 'validation_error', 'Expiry date must be after manufacturing date');

  const batchId = await withTransaction(async (client) => {
    const p = await client.query(
      `SELECT id, sku, default_cash_value, default_points_value, active, eligible_loyalty FROM products WHERE id = $1`,
      [body.productId],
    );
    const product = p.rows[0];
    if (!product) throw new HttpError(404, 'not_found', 'Product not found');
    if (!product.active) throw new HttpError(422, 'product_inactive', 'QR batches can only be generated for active products');
    if (!product.eligible_loyalty) throw new HttpError(422, 'product_not_eligible', 'This product is not eligible for loyalty rewards');

    const cash = body.cashValuePerQr ?? product.default_cash_value;
    const points = body.pointsPerQr ?? product.default_points_value;
    const prefix = body.prefix ?? `ORN-${product.sku}`;
    const width = Math.max(4, String(body.totalQrCount).length);
    const serialFor = (n: number) => `${prefix}-${body.batchNumber}-${String(n).padStart(width, '0')}`;
    if (serialFor(body.totalQrCount).length > 64) {
      throw new HttpError(400, 'validation_error', 'Prefix + batch number is too long for a printable serial (max 64 characters)');
    }

    const b = await client.query(
      `INSERT INTO qr_batches (batch_number, product_id, total_qr_count, cash_value_per_qr, points_per_qr,
                               mfg_date, exp_date, region, campaign, prefix, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [body.batchNumber, product.id, body.totalQrCount, cash, points, body.mfgDate, body.expDate, body.region,
       body.campaign ?? null, prefix, body.notes ?? null, req.admin!.id],
    );
    const id: string = b.rows[0].id;

    const CHUNK = 5000;
    for (let start = 1; start <= body.totalQrCount; start += CHUNK) {
      const serials: string[] = [];
      const tokens: string[] = [];
      for (let n = start; n < start + CHUNK && n <= body.totalQrCount; n++) {
        const s = serialFor(n);
        serials.push(s);
        tokens.push(makeToken(s));
      }
      await client.query(
        `INSERT INTO qr_codes (batch_id, serial_number, encrypted_token, product_id, cash_value, points)
         SELECT $1, s, t, $2, $3, $4 FROM unnest($5::text[], $6::text[]) AS u(s, t)`,
        [id, product.id, cash, points, serials, tokens],
      );
    }
    await auditFromReq(
      req,
      { action: 'qr_batch.create', entityType: 'qr_batch', entityId: id,
        metadata: { batchNumber: body.batchNumber, count: body.totalQrCount, cash, points } },
      client,
    );
    return id;
  });

  const { rows } = await pool.query(`${BATCH_SELECT} WHERE b.id = $1`, [batchId]);
  res.status(201).json({ batch: rows[0] });
});

/**
 * Activate / Pause / Block. Redemption re-reads the batch status inside its own transaction,
 * so a hold takes effect on the very next counter scan — no per-code update is needed.
 */
adminQrBatchesRouter.patch('/:id/status', requirePermission('qrBatches', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { status } = z.object({ status: z.enum(['active', 'paused', 'blocked']) }).parse(req.body);
  const { rows } = await pool.query(
    `WITH old AS (SELECT status FROM qr_batches WHERE id = $1)
     UPDATE qr_batches SET status = $2 WHERE id = $1 RETURNING (SELECT status FROM old) AS previous`,
    [id, status],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Batch not found');
  await auditFromReq(req, { action: 'qr_batch.status', entityType: 'qr_batch', entityId: id, metadata: { from: rows[0].previous, to: status } });
  const updated = await pool.query(`${BATCH_SELECT} WHERE b.id = $1`, [id]);
  res.json({ batch: updated.rows[0] });
});

/** CSV for the printing vendor: serial + signed sticker payload only — never the reward values. */
adminQrBatchesRouter.get('/:id/export-csv', requirePermission('qrBatches', 'export'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = await pool.query(`SELECT batch_number FROM qr_batches WHERE id = $1`, [id]);
  if (!b.rows[0]) throw new HttpError(404, 'not_found', 'Batch not found');
  await auditFromReq(req, { action: 'qr_batch.export_csv', entityType: 'qr_batch', entityId: id });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-qr-${b.rows[0].batch_number}.csv"`);
  res.write('serial_number,qr_payload\n');
  let last = '';
  for (;;) {
    const { rows } = await pool.query(
      `SELECT serial_number, encrypted_token FROM qr_codes
       WHERE batch_id = $1 AND serial_number > $2 ORDER BY serial_number LIMIT 5000`,
      [id, last],
    );
    if (!rows.length) break;
    res.write(rows.map((r) => `${r.serial_number},${r.encrypted_token}`).join('\n') + '\n');
    last = rows[rows.length - 1].serial_number;
  }
  res.end();
});

/** Live QR inventory registry: search by serial/token, filter by batch and status, with redemption proof. */
adminQrCodesRouter.get('/', requirePermission('qrBatches', 'view'), async (req, res) => {
  const q = z
    .object({
      search: z.string().trim().max(130).optional(),
      batchId: z.string().uuid().optional(),
      status: z.enum(['active', 'redeemed', 'blocked']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.search) {
    params.push(q.search);
    where.push(`(qc.encrypted_token = $${params.length} OR qc.serial_number ILIKE $${params.length} || '%')`);
  }
  if (q.batchId) {
    params.push(q.batchId);
    where.push(`qc.batch_id = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    where.push(`qc.status = $${params.length}`);
  }
  // A salesman only sees coupons redeemed at their own dealers.
  const mine = dealerScope(req.admin, 'qc.redeemed_by_dealer_id', params);
  if (mine) where.push(mine);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await pool.query(`SELECT COUNT(*)::int AS n FROM qr_codes qc ${whereSql}`, params);
  const { rows } = await pool.query(
    `SELECT qc.id, qc.serial_number AS "serialNumber", qc.encrypted_token AS "token", qc.status,
            b.batch_number AS "batchNumber", b.status AS "batchStatus", p.name AS "productName", p.sku,
            qc.cash_value AS "cashValue", qc.points, qc.redeemed_at AS "redeemedAt",
            pt.name AS "redeemedByPainter", d.name AS "redeemedByDealer"
     FROM qr_codes qc
     JOIN qr_batches b ON b.id = qc.batch_id
     JOIN products p ON p.id = qc.product_id
     LEFT JOIN painters pt ON pt.id = qc.redeemed_by_painter_id
     LEFT JOIN dealers d ON d.id = qc.redeemed_by_dealer_id
     ${whereSql}
     ORDER BY qc.serial_number
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, q.pageSize, (q.page - 1) * q.pageSize],
  );
  res.json({ codes: rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize });
});
