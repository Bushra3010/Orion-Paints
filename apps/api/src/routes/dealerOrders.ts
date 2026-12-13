import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { currentMonth, MONTH_RE } from '../lib/periods.js';
import { autoPostCreditNotes, cnPeriodLabel } from '../services/creditNotes.js';
import { billStatement, ledgerEntries } from '../services/ledger.js';
import { orderCatalog } from '../services/catalog.js';
import { confirmDelivery, sendDeliveryOtp, SIGNATURE_MAX } from '../services/delivery.js';
import { addOrderItems, loadOrder, ORDER_SELECT, placeOrder, priceCart } from '../services/orders.js';

/** Dealer app: direct factory ordering (PRD 4.2 #5) and the dealer coupon ledger (PRD 4.2 #4). */
export const dealerOrdersRouter = Router();

const cart = z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().positive().max(10_000) })).min(1).max(100);

/** Ordering catalogue: Product → Base (only when the product has bases) → Pack size. `products` is the flat SKU list. */
dealerOrdersRouter.get('/catalog', async (req, res) => {
  const [families, credit] = await Promise.all([
    orderCatalog(pool),
    pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [req.dealer!.id]),
  ]);
  const products = families.flatMap((f) => f.variants.map((v) => ({ ...v, name: f.name, category: f.category, colorSwatch: f.colorSwatch, description: f.description })));
  res.json({ families, products, creditAvailable: credit.rows[0].credit_available });
});

/** Cart review: totals and credit check without placing anything. */
dealerOrdersRouter.post('/orders/quote', async (req, res) => {
  const { items } = z.object({ items: cart }).parse(req.body);
  const priced = await priceCart(pool, items);
  const d = await pool.query(`SELECT credit_limit, credit_available FROM dealers WHERE id = $1`, [req.dealer!.id]);
  res.json({ ...priced, creditLimit: d.rows[0].credit_limit, creditAvailable: d.rows[0].credit_available,
    withinCredit: priced.grandTotal <= d.rows[0].credit_available });
});

dealerOrdersRouter.post('/orders', async (req, res) => {
  const body = z.object({
    items: cart,
    deliveryAddress: z.string().trim().min(10).max(500),
  }).parse(req.body);
  const id = await withTransaction((c) => placeOrder(c, req.dealer!.id, body, req.ip ?? null));
  res.status(201).json({ order: await loadOrder(id, req.dealer!.id) });
});

dealerOrdersRouter.get('/orders', async (req, res) => {
  const { rows } = await pool.query(`${ORDER_SELECT} WHERE o.dealer_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [req.dealer!.id]);
  res.json({ orders: rows });
});

dealerOrdersRouter.get('/orders/:id', async (req, res) => {
  res.json({ order: await loadOrder(z.string().uuid().parse(req.params.id), req.dealer!.id) });
});

/** Add more products to an order Orion has not dispatched yet. */
dealerOrdersRouter.post('/orders/:id/items', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({ items: cart, note: z.string().trim().max(300).optional() }).parse(req.body);
  if (req.dealer!.status !== 'active') throw new HttpError(403, 'dealer_on_hold', 'Your dealer account is on hold. Orders cannot be changed.');
  await withTransaction((c) => addOrderItems(c, id, body, { type: 'dealer', id: req.dealer!.id, name: req.dealer!.name }, req.ip ?? null));
  res.status(201).json({ order: await loadOrder(id, req.dealer!.id) });
});

/** Goods received: OTP to the registered mobile first (method "otp"), or confirm with a drawn signature. */
dealerOrdersRouter.post('/orders/:id/delivery-otp', async (req, res) => {
  res.json(await sendDeliveryOtp(z.string().uuid().parse(req.params.id), req.dealer!.id));
});

dealerOrdersRouter.post('/orders/:id/confirm-delivery', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    method: z.enum(['otp', 'signature']),
    otp: z.string().regex(/^\d{6}$/).optional(),
    signature: z.string().max(SIGNATURE_MAX).optional(),
    receiverName: z.string().trim().min(2).max(120),
    note: z.string().trim().max(500).optional(),
  }).parse(req.body);
  await confirmDelivery(id, req.dealer!, body, req.ip ?? null);
  res.json({ order: await loadOrder(id, req.dealer!.id) });
});

/** One-tap repeat: same products and quantities at today's prices, to the same address. */
dealerOrdersRouter.post('/orders/:id/repeat', async (req, res) => {
  const prev = await loadOrder(z.string().uuid().parse(req.params.id), req.dealer!.id);
  const items = prev.items.map((i: { productId: string; quantity: number }) => ({ productId: i.productId, quantity: i.quantity }));
  const id = await withTransaction((c) =>
    placeOrder(c, req.dealer!.id, { items, deliveryAddress: prev.deliveryAddress, paymentTerms: prev.paymentTerms, repeatOf: prev.id }, req.ip ?? null),
  );
  res.status(201).json({ order: await loadOrder(id, req.dealer!.id) });
});

dealerOrdersRouter.get('/coupon-ledger', async (req, res) => {
  await autoPostCreditNotes();
  const month = z.object({ month: z.string().regex(MONTH_RE).optional() }).parse(req.query).month ?? currentMonth();
  const [scans, cn] = await Promise.all([
    pool.query(
      `SELECT s.id, s.scanned_at AS "scannedAt", s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason",
              s.cash_paid AS "cashPaid", s.points_earned AS points, p.name AS "painterName", pr.name AS "productName",
              pr.pack_size AS "packSize", b.batch_number AS "batchNumber"
       FROM qr_scans s
       LEFT JOIN painters p ON p.id = s.painter_id
       LEFT JOIN qr_codes qc ON qc.id = s.qr_code_id
       LEFT JOIN products pr ON pr.id = qc.product_id
       LEFT JOIN qr_batches b ON b.id = qc.batch_id
       WHERE s.dealer_id = $1 AND to_char(s.scanned_at AT TIME ZONE $2, 'YYYY-MM') = $3
       ORDER BY s.scanned_at DESC`,
      [req.dealer!.id, config.timezone, month],
    ),
    pool.query(
      `SELECT cn_number AS "cnNumber", status, valid_scans AS "validScans", total_coupon_cash_value AS "totalCash",
              adjustments, approved_amount AS "approvedAmount", cn_date::text AS date, period_kind AS "periodKind",
              reconciliation_month AS month, posted_at AS "postedAt"
       FROM dealer_credit_notes WHERE dealer_id = $1 AND reconciliation_month = $2 ORDER BY cn_date DESC`,
      [req.dealer!.id, month],
    ),
  ]);
  const APPROVED = ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'];
  const cns = cn.rows.map((c) => ({
    cnNumber: c.cnNumber, date: c.date, periodLabel: cnPeriodLabel(c), status: c.status, validScans: c.validScans,
    amount: APPROVED.includes(c.status) ? c.approvedAmount : Math.round((c.totalCash + c.adjustments) * 100) / 100,
    posted: Boolean(c.postedAt),
  }));
  const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
  const approved = cn.rows.filter((c) => APPROVED.includes(c.status));
  const latest = cn.rows[0];
  // A month with no scans yet is an empty ledger, not an error.
  res.json({
    month,
    scans: scans.rows,
    creditNotes: cns,
    totals: {
      validScans: sum(cn.rows.map((c) => c.validScans)),
      totalCashPaid: sum(cn.rows.map((c) => c.totalCash)),
      cnEligibleAmount: sum(cn.rows.map((c) => c.totalCash + c.adjustments)),
      cnApprovedAmount: approved.length ? sum(approved.map((c) => c.approvedAmount)) : null,
      cnPostedAmount: sum(cns.filter((c) => c.posted).map((c) => c.amount)),
      cnStatus: latest?.status ?? 'draft',
      cnNumber: latest?.cnNumber ?? null,
    },
  });
});

/**
 * Dealer account statement: credit limit and dues, bill-wise outstanding (oldest first), what has been credited
 * (payments, CNs, rebates), recent ledger lines, and orders still open or waiting for stock.
 */
dealerOrdersRouter.get('/statement', async (req, res) => {
  await autoPostCreditNotes();
  const id = req.dealer!.id;
  const [d, entries, bills, pending, month, cnPending] = await Promise.all([
    pool.query(`SELECT credit_limit, credit_available FROM dealers WHERE id = $1`, [id]),
    ledgerEntries(pool, id, 100),
    billStatement(pool, id),
    pool.query(`${ORDER_SELECT} WHERE o.dealer_id = $1 AND o.status IN ('backorder', 'submitted', 'processing', 'dispatched')
                ORDER BY o.created_at DESC`, [id]),
    pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type IN ('order') OR (entry_type = 'adjustment' AND amount > 0)), 0) AS billed,
              COALESCE(-SUM(amount) FILTER (WHERE entry_type = 'payment'), 0) AS paid,
              COALESCE(-SUM(amount) FILTER (WHERE entry_type = 'credit_note'), 0) AS "creditNotes"
       FROM dealer_ledger_entries
       WHERE dealer_id = $1 AND to_char(created_at AT TIME ZONE $2, 'YYYY-MM') = to_char(NOW() AT TIME ZONE $2, 'YYYY-MM')`,
      [id, config.timezone],
    ),
    pool.query(
      `SELECT COUNT(*)::int AS n, COALESCE(SUM(total_coupon_cash_value + adjustments), 0) AS amount
       FROM dealer_credit_notes WHERE dealer_id = $1 AND posted_at IS NULL AND status IN ('draft', 'under_verification', 'disputed')`,
      [id],
    ),
  ]);
  const limit = d.rows[0].credit_limit;
  const available = d.rows[0].credit_available;
  res.json({
    creditLimit: limit,
    creditAvailable: available,
    outstanding: Math.round((limit - available) * 100) / 100,
    ...bills,
    thisMonth: month.rows[0],
    creditNotesAwaitingPosting: cnPending.rows[0],
    pendingOrders: pending.rows,
    entries,
  });
});
