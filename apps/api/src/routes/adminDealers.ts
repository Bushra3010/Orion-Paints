import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { currentMonth, fyLabel, MONTH_RE, monthLabel } from '../lib/periods.js';
import { dealerScope, regionGuard, regionScope, requirePermission, salesmanScope } from '../middleware/auth.js';
import { periodFor, productGaps, purchasedBySku, scannedBySku, totals } from '../services/consumption.js';
import { assignDealerSalesman, salesmenWithDistricts } from '../services/salesmen.js';
import { billStatement, ledgerEntries, PAYMENT_MODE_LABEL, PAYMENT_MODES, postLedger, recomputeCredit } from '../services/ledger.js';

export const adminDealersRouter = Router();
// Region-restricted staff and salesmen get 404 for dealers outside their scope (covers ledger, payments and every /:id route).
adminDealersRouter.param('id', regionGuard(`SELECT region, salesman_id FROM dealers WHERE id = $1`));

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
  /** Days after the bill date a bill falls due (payment reminders). */
  creditDays: z.number().int().min(0).max(365).optional(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  /** Defaults to the city on create. The district decides the salesman unless one is picked by hand. */
  district: z.string().trim().min(2).max(80).transform((s) => s.replace(/\s+/g, ' ')).optional(),
  /** 'auto' = the district's salesman; a staff id = picked by hand (override); null = nobody (override). */
  salesmanId: z.union([z.literal('auto'), z.string().uuid(), z.null()]).optional(),
});

const COLS: Record<string, string> = {
  code: 'code', name: 'name', contactPerson: 'contact_person', phone: 'phone', email: 'email', region: 'region',
  state: 'state', city: 'city', address: 'address', creditLimit: 'credit_limit', creditDays: 'credit_days', latitude: 'latitude', longitude: 'longitude',
  district: 'district',
};

const DEALER_SELECT = `SELECT d.id, d.code, d.name, d.contact_person AS "contactPerson", d.phone, d.email, d.region, d.state, d.city,
  d.address, d.credit_limit AS "creditLimit", d.credit_days AS "creditDays", d.credit_available AS "creditAvailable", d.status, d.latitude, d.longitude,
  d.created_at AS "createdAt", d.district, d.salesman_id AS "salesmanId", sm.name AS "salesmanName", d.salesman_override AS "salesmanOverride",
  (SELECT COUNT(*)::int FROM painters p WHERE p.mapped_dealer_id = d.id AND p.status <> 'archived') AS "mappedPainters"
  FROM dealers d LEFT JOIN internal_users sm ON sm.id = d.salesman_id`;

/** A salesman may only keep a dealer for themselves; reassigning dealers is HQ's job. */
function salesmanChoice(admin: Parameters<typeof salesmanScope>[0], choice: string | null | undefined, creating: boolean) {
  const self = salesmanScope(admin);
  if (!self) return choice;
  if (choice !== undefined && choice !== self) throw new HttpError(403, 'forbidden', 'Only HQ can change which salesman a dealer belongs to');
  return creating ? self : choice;
}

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
  salesmanId: z.union([z.string().uuid(), z.enum(['all', 'none'])]).default('all'),
});

adminDealersRouter.get('/', requirePermission('dealers', 'view'), async (req, res) => {
  const q = listQuery.parse(req.query);
  const locked = regionScope(req.admin);
  if (locked) q.region = locked; // region-restricted staff only ever see their own region
  const month = q.month ?? currentMonth();
  const { start, end } = periodFor(month, q.timeframe);

  const where: string[] = [];
  const params: unknown[] = [];
  const mine = dealerScope(req.admin, 'd.id', params); // salesmen only ever see their mapped dealers
  if (mine) where.push(mine);
  if (q.salesmanId === 'none') where.push(`d.salesman_id IS NULL`);
  else if (q.salesmanId !== 'all') {
    params.push(q.salesmanId);
    where.push(`d.salesman_id = $${params.length}`);
  }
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
    where.push(`(d.name ILIKE $${params.length} OR d.code ILIKE $${params.length} OR d.city ILIKE $${params.length} OR d.district ILIKE $${params.length} OR d.phone LIKE $${params.length})`);
  }
  const [dealers, bought, scanned, gaps, salesmen] = await Promise.all([
    pool.query(`${DEALER_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.name`, params),
    purchasedBySku(start, end),
    scannedBySku(start, end),
    productGaps(month),
    salesmanScope(req.admin) ? Promise.resolve([]) : salesmenWithDistricts(),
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
    // For the Salesman filter and the Add/Edit Dealer picker (district → salesman auto-fill).
    salesmen,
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
  body.district ??= body.city;
  const choice = salesmanChoice(req.admin, body.salesmanId, true);
  await assertPhoneFree(body.phone);
  const keys = Object.keys(COLS).filter((k) => (body as Record<string, unknown>)[k] !== undefined);
  const rows = await withTransaction(async (c) => {
    const r = await c.query(
      `INSERT INTO dealers (${keys.map((k) => COLS[k]).join(', ')}, credit_available)
       VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
      [...keys.map((k) => (body as Record<string, unknown>)[k] ?? null), body.creditLimit],
    );
    await assignDealerSalesman(c, r.rows[0].id, choice ?? 'auto');
    return r.rows;
  });
  await auditFromReq(req, { action: 'dealer.create', entityType: 'dealer', entityId: rows[0].id,
    metadata: { code: body.code, district: body.district, salesmanId: body.salesmanId } });
  const created = await pool.query(`${DEALER_SELECT} WHERE d.id = $1`, [rows[0].id]);
  res.status(201).json({ dealer: created.rows[0] });
});

adminDealersRouter.patch('/:id', requirePermission('dealers', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = dealerSchema.partial().parse(req.body);
  const keys = Object.keys(COLS).filter((k) => k in req.body && (body as Record<string, unknown>)[k] !== undefined);
  const choice = salesmanChoice(req.admin, body.salesmanId, false);
  if (!keys.length && choice === undefined) throw new HttpError(400, 'validation_error', 'No fields to update');
  if (body.phone) await assertPhoneFree(body.phone, id);
  await withTransaction(async (c) => {
    const r = keys.length
      ? await c.query(
        `UPDATE dealers SET ${keys.map((k, i) => `${COLS[k]} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [id, ...keys.map((k) => (body as Record<string, unknown>)[k] ?? null)],
      )
      : await c.query(`SELECT id FROM dealers WHERE id = $1`, [id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Dealer not found');
    if (keys.includes('creditLimit')) await recomputeCredit(c, id);
    // A new district re-maps the dealer to that district's salesman (unless the salesman was picked by hand).
    await assignDealerSalesman(c, id, choice);
    await auditFromReq(req, { action: 'dealer.update', entityType: 'dealer', entityId: id,
      metadata: { fields: choice === undefined ? keys : [...keys, 'salesmanId'], creditLimit: body.creditLimit, salesmanId: body.salesmanId } }, c);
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
 * Bill notes: the physical Tally bill / government challan number written against an app bill, so the two can be
 * matched. One note per bill (an order, or a stand-alone debit note); an empty note removes it.
 */
adminDealersRouter.put('/:id/bills/:billId/note', requirePermission('dealers', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const billId = z.string().uuid().parse(req.params.billId);
  const { note } = z.object({ note: z.string().trim().max(300) }).parse(req.body);
  const bill = await pool.query(
    `SELECT order_number AS no FROM factory_orders WHERE id = $1 AND dealer_id = $2
     UNION ALL SELECT COALESCE(reference_no, 'DN') FROM dealer_ledger_entries WHERE id = $1 AND dealer_id = $2 AND entry_type = 'debit_note'`,
    [billId, id],
  );
  if (!bill.rows[0]) throw new HttpError(404, 'not_found', 'Bill not found for this dealer');
  const before = (await pool.query(`SELECT note FROM dealer_bill_notes WHERE bill_id = $1`, [billId])).rows[0]?.note ?? null;
  if (note) {
    await pool.query(
      `INSERT INTO dealer_bill_notes (bill_id, dealer_id, note, updated_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (bill_id) DO UPDATE SET note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [billId, id, note, req.admin!.id],
    );
  } else {
    await pool.query(`DELETE FROM dealer_bill_notes WHERE bill_id = $1`, [billId]);
  }
  await auditFromReq(req, { action: 'bill.note', entityType: 'dealer_bill', entityId: billId,
    metadata: { dealerId: id, bill: bill.rows[0].no, from: before, to: note || null } });
  res.json({ billId, note: note || null });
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
      dealerId: id, type: 'payment', amount: -body.amount, referenceNo: reference, paymentMode: body.mode, applyToBillId: body.billId ?? null,
      description: body.mode === 'bank' ? `Payment received · ${label}${reference ? ` · ${reference}` : ''}` : `${label}${reference ? ` · ${reference}` : ''}`,
      createdBy: req.admin!.id,
    });
    await auditFromReq(req, { action: 'dealer.payment', entityType: 'dealer', entityId: id,
      metadata: { amount: body.amount, mode: body.mode, reference, billId: body.billId ?? null } }, c);
  });
  const updated = await pool.query(`SELECT credit_available AS "creditAvailable" FROM dealers WHERE id = $1`, [id]);
  res.status(201).json({ ...updated.rows[0], ...(await billStatement(pool, id)) });
});

/**
 * Debit Note (DN): charges the dealer extra, e.g. additional material sent with an existing bill. With `orderId`
 * the DN belongs to that bill (its amount and due go up); without, it is a due item of its own. Either way it
 * settles bill-wise, and any money already on account clears it straight away.
 */
adminDealersRouter.post('/:id/debit-notes', requirePermission('dealers', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z
    .object({
      amount: z.number().positive().max(1_000_000_000).multipleOf(0.01),
      particulars: z.string().trim().min(3).max(300),
      reference: z.string().trim().max(120).optional(),
      orderId: z.string().uuid().optional(),
    })
    .parse(req.body);
  const dn = await withTransaction(async (c) => {
    const d = await c.query(`SELECT id, code FROM dealers WHERE id = $1 FOR UPDATE`, [id]);
    if (!d.rows[0]) throw new HttpError(404, 'not_found', 'Dealer not found');
    let orderNumber: string | null = null;
    if (body.orderId) {
      const o = await c.query(`SELECT order_number FROM factory_orders WHERE id = $1 AND dealer_id = $2 AND status <> 'cancelled'`, [body.orderId, id]);
      if (!o.rows[0]) throw new HttpError(404, 'bill_not_found', 'That bill does not belong to this dealer or was cancelled');
      orderNumber = o.rows[0].order_number;
    }
    const seq = await c.query(
      `SELECT to_char(NOW() AT TIME ZONE $2, 'YYMMDD') AS day,
              COUNT(*) FILTER (WHERE (created_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date) + 1 AS n
       FROM dealer_ledger_entries WHERE dealer_id = $1 AND entry_type = 'debit_note'`,
      [id, config.timezone],
    );
    const dnNumber = `DN-${seq.rows[0].day}-${d.rows[0].code}${Number(seq.rows[0].n) > 1 ? `-${seq.rows[0].n}` : ''}`;
    await postLedger(c, {
      dealerId: id, type: 'debit_note', amount: body.amount, referenceNo: dnNumber, linkedOrderId: body.orderId ?? null,
      description: `Debit note ${dnNumber}${orderNumber ? ` · with bill ${orderNumber}` : ''} · ${body.particulars}${body.reference ? ` · ${body.reference}` : ''}`,
      createdBy: req.admin!.id,
    });
    await auditFromReq(req, { action: 'dealer.debit_note', entityType: 'dealer', entityId: id,
      metadata: { dnNumber, amount: body.amount, orderId: body.orderId ?? null, particulars: body.particulars } }, c);
    return dnNumber;
  });
  const updated = await pool.query(`SELECT credit_available AS "creditAvailable" FROM dealers WHERE id = $1`, [id]);
  res.status(201).json({ dnNumber: dn, ...updated.rows[0], ...(await billStatement(pool, id)) });
});
