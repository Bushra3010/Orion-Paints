import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { currentMonth, fyLabel, MONTH_RE, monthLabel } from '../lib/periods.js';
import { regionGuard, regionScope, requirePermission } from '../middleware/auth.js';
import { periodFor, productGaps, purchasedBySku, scannedBySku, totals } from '../services/consumption.js';
import { billStatement, ledgerEntries, PAYMENT_MODE_LABEL, PAYMENT_MODES, postLedger, recomputeCredit } from '../services/ledger.js';

export const adminDealersRouter = Router();
adminDealersRouter.param('id', regionGuard(`SELECT region FROM dealers WHERE id = $1`));

export const REGIONS = ['North', 'South', 'East', 'West', 'Central'] as const;

const phone = z
  .string()
  .transform((s) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((s) => /^[6-9]\d{9}$/.test(s), 'Enter a valid 10-digit Indian mobile number');

const dealerSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and hyphens only').toUpperCase(),
  name: z.string().trim().min(2).max(160),
  contactPerson: z.string().trim().min(2).max(120),
  phone,
  email: z.string().trim().email().max(160).nullish().or(z.literal('').transform(() => null)),
  region: z.enum(REGIONS),
  state: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  address: z.string().trim().max(500).nullish(),
  creditLimit: z.number().nonnegative().max(1_000_000_000).multipleOf(0.01),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
});

const COLS: Record<string, string> = {
  code: 'code', name: 'name', contactPerson: 'contact_person', phone: 'phone', email: 'email', region: 'region',
  state: 'state', city: 'city', address: 'address', creditLimit: 'credit_limit', latitude: 'latitude', longitude: 'longitude',
};

const DEALER_SELECT = `SELECT d.id, d.code, d.name, d.contact_person AS "contactPerson", d.phone, d.email, d.region, d.state, d.city,
  d.address, d.credit_limit AS "creditLimit", d.credit_available AS "creditAvailable", d.status, d.latitude, d.longitude,
  d.created_at AS "createdAt",
  (SELECT COUNT(*)::int FROM painters p WHERE p.mapped_dealer_id = d.id AND p.status <> 'archived') AS "mappedPainters"
  FROM dealers d`;

/** Login routes a phone to dealer or painter, so a number may belong to only one account of either kind. */
async function assertPhoneFree(phoneNo: string, exceptDealerId?: string) {
  const { rows } = await pool.query(
    `SELECT 'dealer' AS kind FROM dealers WHERE phone = $1 AND id IS DISTINCT FROM $2
     UNION ALL SELECT 'painter' FROM painters WHERE phone = $1`,
    [phoneNo, exceptDealerId ?? null],
  );
  if (rows[0]) throw new HttpError(409, 'duplicate', `This phone number is already registered to a ${rows[0].kind}.`);
}

const listQuery = z.object({
  timeframe: z.enum(['monthly', 'yearly']).default('monthly'),
  month: z.string().regex(MONTH_RE).optional(),
  region: z.string().max(40).optional(),
  status: z.enum(['active', 'hold', 'archived', 'all']).default('all'),
  search: z.string().trim().max(80).optional(),
});

adminDealersRouter.get('/', requirePermission('dealers', 'view'), async (req, res) => {
  const q = listQuery.parse(req.query);
  const locked = regionScope(req.admin);
  if (locked) q.region = locked; // region-restricted staff only ever see their own region
  const month = q.month ?? currentMonth();
  const { start, end } = periodFor(month, q.timeframe);

  const where: string[] = [];
  const params: unknown[] = [];
  if (q.region && q.region !== 'all') {
    params.push(q.region);
    where.push(`d.region = $${params.length}`);
  }
  if (q.status === 'all') where.push(`d.status <> 'archived'`);
  else {
    params.push(q.status);
    where.push(`d.status = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(d.name ILIKE $${params.length} OR d.code ILIKE $${params.length} OR d.city ILIKE $${params.length} OR d.phone LIKE $${params.length})`);
  }
  const [dealers, bought, scanned, gaps] = await Promise.all([
    pool.query(`${DEALER_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.name`, params),
    purchasedBySku(start, end),
    scannedBySku(start, end),
    productGaps(month),
  ]);

  const rows = dealers.rows.map((d) => {
    const p = totals(bought.get(d.id));
    const s = totals(scanned.get(d.id));
    const g = gaps.get(d.id) ?? [];
    return {
      ...d,
      consumption: { litres: p.litres, kg: p.kg, turnover: p.turnover, packs: p.packs },
      scanned: { litres: s.litres, kg: s.kg, scans: s.packs, cashPaid: s.turnover },
      productGapCount: g.length,
      topProductGaps: g.slice(0, 3).map((x) => ({ sku: x.sku, name: x.name, category: x.category })),
    };
  });
  const sum = rows.reduce(
    (a, r) => ({ litres: a.litres + r.consumption.litres, kg: a.kg + r.consumption.kg, turnover: a.turnover + r.consumption.turnover,
      dealersWithGaps: a.dealersWithGaps + (r.productGapCount ? 1 : 0) }),
    { litres: 0, kg: 0, turnover: 0, dealersWithGaps: 0 },
  );
  res.json({
    dealers: rows,
    summary: { ...sum, turnover: Math.round(sum.turnover * 100) / 100 },
    period: { timeframe: q.timeframe, month, start, end, label: q.timeframe === 'monthly' ? monthLabel(month) : `${fyLabel(month)} to ${monthLabel(month)}` },
    regions: REGIONS,
  });
});

adminDealersRouter.get('/:id', requirePermission('dealers', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`${DEALER_SELECT} WHERE d.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');
  res.json({ dealer: rows[0] });
});

/** Product-wise Maal Khapat for one dealer: monthly and financial-year-to-date, plus product gaps. */
adminDealersRouter.get('/:id/consumption', requirePermission('dealers', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const month = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query).month ?? currentMonth();
  const d = await pool.query(`SELECT id, status FROM dealers WHERE id = $1`, [id]);
  if (!d.rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');

  const m = periodFor(month, 'monthly');
  const y = periodFor(month, 'yearly');
  const [pm, py, sm, sy, products, gaps] = await Promise.all([
    purchasedBySku(m.start, m.end, id), purchasedBySku(y.start, y.end, id),
    scannedBySku(m.start, m.end, id), scannedBySku(y.start, y.end, id),
    pool.query(`SELECT id, sku, name, category, unit, pack_size AS "packSize", active, color_swatch AS "colorSwatch" FROM products ORDER BY category, name`),
    productGaps(month),
  ]);
  const pick = (map: Map<string, { productId: string; volume: number; packs: number; turnover: number }[]>, pid: string) =>
    map.get(id)?.find((r) => r.productId === pid) ?? { volume: 0, packs: 0, turnover: 0 };
  const skus = products.rows
    .map((p) => ({
      ...p,
      monthly: { purchased: pick(pm, p.id), scanned: pick(sm, p.id) },
      yearly: { purchased: pick(py, p.id), scanned: pick(sy, p.id) },
    }))
    .filter((r) => r.active || r.yearly.purchased.packs || r.yearly.scanned.packs);
  res.json({
    month,
    monthLabel: monthLabel(month),
    yearLabel: `${fyLabel(month)} to date`,
    skus,
    productGaps: d.rows[0].status === 'active' ? gaps.get(id) ?? [] : [],
  });
});

adminDealersRouter.post('/', requirePermission('dealers', 'edit'), async (req, res) => {
  const body = dealerSchema.parse(req.body);
  await assertPhoneFree(body.phone);
  const keys = Object.keys(COLS).filter((k) => (body as Record<string, unknown>)[k] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO dealers (${keys.map((k) => COLS[k]).join(', ')}, credit_available)
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
    [...keys.map((k) => (body as Record<string, unknown>)[k] ?? null), body.creditLimit],
  );
  await auditFromReq(req, { action: 'dealer.create', entityType: 'dealer', entityId: rows[0].id, metadata: { code: body.code } });
  const created = await pool.query(`${DEALER_SELECT} WHERE d.id = $1`, [rows[0].id]);
  res.status(201).json({ dealer: created.rows[0] });
});

adminDealersRouter.patch('/:id', requirePermission('dealers', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = dealerSchema.partial().parse(req.body);
  const keys = Object.keys(COLS).filter((k) => k in req.body && (body as Record<string, unknown>)[k] !== undefined);
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  if (body.phone) await assertPhoneFree(body.phone, id);
  await withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE dealers SET ${keys.map((k, i) => `${COLS[k]} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [id, ...keys.map((k) => (body as Record<string, unknown>)[k] ?? null)],
    );
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Dealer not found');
    if (keys.includes('creditLimit')) await recomputeCredit(c, id);
    await auditFromReq(req, { action: 'dealer.update', entityType: 'dealer', entityId: id, metadata: { fields: keys, creditLimit: body.creditLimit } }, c);
  });
  const updated = await pool.query(`${DEALER_SELECT} WHERE d.id = $1`, [id]);
  res.json({ dealer: updated.rows[0] });
});

/** Hold blocks counter redemptions and new orders immediately; archive is the soft delete (no hard deletes). */
adminDealersRouter.patch('/:id/status', requirePermission('dealers', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { status, reason } = z.object({ status: z.enum(['active', 'hold', 'archived']), reason: z.string().trim().max(500).optional() }).parse(req.body);
  const { rows } = await pool.query(
    `WITH old AS (SELECT status FROM dealers WHERE id = $1) UPDATE dealers SET status = $2 WHERE id = $1 RETURNING (SELECT status FROM old) AS previous`,
    [id, status],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');
  await auditFromReq(req, { action: 'dealer.status', entityType: 'dealer', entityId: id, metadata: { from: rows[0].previous, to: status, reason } });
  const updated = await pool.query(`${DEALER_SELECT} WHERE d.id = $1`, [id]);
  res.json({ dealer: updated.rows[0] });
});

adminDealersRouter.get('/:id/ledger', requirePermission('dealers', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const d = await pool.query(`SELECT credit_limit, credit_available FROM dealers WHERE id = $1`, [id]);
  if (!d.rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');
  const [entries, bills] = await Promise.all([ledgerEntries(pool, id), billStatement(pool, id)]);
  res.json({
    creditLimit: d.rows[0].credit_limit,
    creditAvailable: d.rows[0].credit_available,
    outstanding: Math.round((d.rows[0].credit_limit - d.rows[0].credit_available) * 100) / 100,
    entries,
    ...bills,
    paymentModes: PAYMENT_MODES.map((m) => ({ value: m, label: PAYMENT_MODE_LABEL[m] })),
  });
});

/**
 * Payment / adjustment received from the dealer in one of four modes. With `billId` it clears that bill first;
 * any excess (and any amount without a bill) clears the oldest open bills, like Tally's bill-wise adjustment.
 */
adminDealersRouter.post('/:id/payments', requirePermission('dealers', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z
    .object({
      amount: z.number().positive().max(1_000_000_000).multipleOf(0.01),
      mode: z.enum(PAYMENT_MODES).default('bank'),
      reference: z.string().trim().max(120).optional(),
      billId: z.string().uuid().optional(),
    })
    .refine((b) => b.mode !== 'bank' || (b.reference?.length ?? 0) >= 4, { path: ['reference'], message: 'Enter the UTR / transaction details' })
    .parse(req.body);
  const reference = body.reference || null;
  await withTransaction(async (c) => {
    const d = await c.query(`SELECT id FROM dealers WHERE id = $1 FOR UPDATE`, [id]);
    if (!d.rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');
    const label = PAYMENT_MODE_LABEL[body.mode];
    await postLedger(c, {
      dealerId: id, type: 'payment', amount: -body.amount, referenceNo: reference, paymentMode: body.mode, applyToOrderId: body.billId ?? null,
      description: body.mode === 'bank' ? `Payment received · ${label}${reference ? ` · ${reference}` : ''}` : `${label}${reference ? ` · ${reference}` : ''}`,
      createdBy: req.admin!.id,
    });
    await auditFromReq(req, { action: 'dealer.payment', entityType: 'dealer', entityId: id,
      metadata: { amount: body.amount, mode: body.mode, reference, billId: body.billId ?? null } }, c);
  });
  const updated = await pool.query(`SELECT credit_available AS "creditAvailable" FROM dealers WHERE id = $1`, [id]);
  res.status(201).json({ ...updated.rows[0], ...(await billStatement(pool, id)) });
});
