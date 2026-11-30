import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { currentMonth, MONTH_RE } from '../lib/periods.js';
import { loadOrder, ORDER_SELECT, placeOrder, priceCart } from '../services/orders.js';

/** Dealer app: direct factory ordering (PRD 4.2 #5) and the dealer coupon ledger (PRD 4.2 #4). */
export const dealerOrdersRouter = Router();

const cart = z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().positive().max(10_000) })).min(1).max(100);

dealerOrdersRouter.get('/catalog', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, sku, name, category, pack_size AS "packSize", unit, mrp, dealer_price AS "dealerPrice", color_swatch AS "colorSwatch", description
     FROM products WHERE active ORDER BY category, name`,
  );
  res.json({ products: rows, gstRate: config.orders.gstRate, paymentTerms: config.orders.paymentTerms,
    freight: { flat: config.orders.freightFlat, freeAbove: config.orders.freeFreightAbove },
    creditAvailable: (await pool.query(`SELECT credit_available FROM dealers WHERE id = $1`, [req.dealer!.id])).rows[0].credit_available });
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
    paymentTerms: z.enum(config.orders.paymentTerms),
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
              adjustments, approved_amount AS "approvedAmount"
       FROM dealer_credit_notes WHERE dealer_id = $1 AND reconciliation_month = $2`,
      [req.dealer!.id, month],
    ),
  ]);
  const c = cn.rows[0];
  if (!scans.rows.length && !c) throw new HttpError(404, 'not_found', 'No coupon activity for this month');
  res.json({
    month,
    scans: scans.rows,
    totals: {
      validScans: c?.validScans ?? 0,
      totalCashPaid: c?.totalCash ?? 0,
      cnEligibleAmount: c ? c.totalCash + c.adjustments : 0,
      cnApprovedAmount: c && ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'].includes(c.status) ? c.approvedAmount : null,
      cnStatus: c?.status ?? 'draft',
      cnNumber: c?.cnNumber ?? null,
    },
  });
});
