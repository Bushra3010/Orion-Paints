import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { dealerScope, regionGuard, requirePermission } from '../middleware/auth.js';
import { postLedger, releaseBillAllocations } from '../services/ledger.js';
import { loadOrder, ORDER_SELECT } from '../services/orders.js';

export const adminOrdersRouter = Router();
// Salesmen only see and act on their own dealers' orders (404 otherwise).
adminOrdersRouter.param('id', regionGuard(`SELECT d.salesman_id FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id WHERE o.id = $1`));

const FLOW = ['submitted', 'processing', 'dispatched', 'delivered'] as const;
type Status = (typeof FLOW)[number] | 'cancelled' | 'backorder';
/** Position in the forward flow; a back-order (and cancelled) sits before it at -1. */
const stage = (s: Status) => FLOW.indexOf(s as (typeof FLOW)[number]);

adminOrdersRouter.get('/', requirePermission('orders', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum(['submitted', 'processing', 'dispatched', 'delivered', 'cancelled', 'backorder', 'open', 'all']).default('all'),
    search: z.string().trim().max(80).optional(),
    dealerId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status === 'open') where.push(`o.status IN ('backorder', 'submitted', 'processing', 'dispatched')`);
  else if (q.status !== 'all') {
    params.push(q.status);
    where.push(`o.status = $${params.length}`);
  }
  if (q.dealerId) {
    params.push(q.dealerId);
    where.push(`o.dealer_id = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(o.order_number ILIKE $${params.length} OR d.name ILIKE $${params.length} OR d.code ILIKE $${params.length} OR o.dispatch_docket ILIKE $${params.length})`);
  }
  const mine = dealerScope(req.admin, 'o.dealer_id', params);
  if (mine) where.push(mine);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countParams: unknown[] = [];
  const countScope = dealerScope(req.admin, 'o.dealer_id', countParams);
  const [list, total, counts] = await Promise.all([
    pool.query(`${ORDER_SELECT} ${w} ORDER BY o.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize]),
    pool.query(`SELECT COUNT(*)::int AS n FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id ${w}`, params),
    pool.query(`SELECT o.status, COUNT(*)::int AS n, COALESCE(SUM(o.grand_total), 0) AS value FROM factory_orders o
                ${countScope ? `WHERE ${countScope}` : ''} GROUP BY o.status`, countParams),
  ]);
  res.json({ orders: list.rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize, statusCounts: counts.rows });
});

adminOrdersRouter.get('/:id', requirePermission('orders', 'view'), async (req, res) => {
  res.json({ order: await loadOrder(z.string().uuid().parse(req.params.id)) });
});

/**
 * Lifecycle: submitted → processing → dispatched → delivered (forward only; steps may be skipped).
 * Dispatch needs the docket / LR number. Cancelling is possible until dispatch and releases the dealer's credit.
 * A back-order (pending stock) is released to the factory by moving it to submitted (or straight on).
 */
adminOrdersRouter.patch('/:id', requirePermission('orders', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    status: z.enum(['submitted', 'processing', 'dispatched', 'delivered', 'cancelled']),
    dispatchDocket: z.string().trim().min(3).max(80).optional(),
    carrier: z.string().trim().min(2).max(80).optional(),
    cancelReason: z.string().trim().min(3).max(500).optional(),
  }).parse(req.body);
  if (body.status === 'cancelled' && !req.admin!.permissions.orders?.approve) {
    throw new HttpError(403, 'forbidden', 'Requires permission orders.approve to cancel an order');
  }

  await withTransaction(async (c) => {
    const { rows } = await c.query(`SELECT id, order_number, dealer_id, status, grand_total, dispatch_docket FROM factory_orders WHERE id = $1 FOR UPDATE`, [id]);
    const o = rows[0];
    if (!o) throw new HttpError(404, 'not_found', 'Order not found');
    const from = o.status as Status;
    const to = body.status as Status;

    if (to === 'cancelled') {
      if (!['submitted', 'processing', 'backorder'].includes(from)) throw new HttpError(409, 'invalid_transition', `A ${from} order cannot be cancelled`);
      if (!body.cancelReason) throw new HttpError(400, 'validation_error', 'cancelReason: A reason is required to cancel an order');
      await c.query(`SELECT id FROM dealers WHERE id = $1 FOR UPDATE`, [o.dealer_id]);
      await c.query(`UPDATE factory_orders SET status = 'cancelled', cancelled_at = NOW(), cancel_reason = $2 WHERE id = $1`, [id, body.cancelReason]);
      // Whatever was already cleared against this bill goes back on account and settles the next bills.
      await releaseBillAllocations(c, id);
      await postLedger(c, { dealerId: o.dealer_id, type: 'order_cancel', amount: -o.grand_total, referenceId: id, referenceNo: o.order_number,
        description: `Order ${o.order_number} cancelled`, createdBy: req.admin!.id });
    } else {
      // A back-order sits before the normal flow, so any forward step (normally "submitted") releases it.
      if (from === 'cancelled' || stage(to) <= stage(from)) {
        throw new HttpError(409, 'invalid_transition', `Cannot move a ${from} order to ${to}`);
      }
      const docket = body.dispatchDocket ?? o.dispatch_docket;
      if (stage(to) >= stage('dispatched') && !docket) {
        throw new HttpError(400, 'validation_error', 'dispatchDocket: The dispatch docket / LR number is required to dispatch');
      }
      await c.query(
        `UPDATE factory_orders SET status = $2::factory_order_status, dispatch_docket = $3, carrier = COALESCE($4, carrier),
           processing_at = CASE WHEN $2::text = 'submitted' THEN processing_at WHEN processing_at IS NULL THEN NOW() ELSE processing_at END,
           released_at = CASE WHEN $5::text = 'backorder' THEN NOW() ELSE released_at END,
           dispatched_at = CASE WHEN $2::text IN ('dispatched', 'delivered') AND dispatched_at IS NULL THEN NOW() ELSE dispatched_at END,
           delivered_at = CASE WHEN $2::text = 'delivered' THEN NOW() ELSE delivered_at END
         WHERE id = $1`,
        [id, to, docket ?? null, body.carrier ?? null, from],
      );
    }
    await auditFromReq(req, { action: 'order.status', entityType: 'factory_order', entityId: id,
      metadata: { from, to, docket: body.dispatchDocket, reason: body.cancelReason } }, c);
  });
  res.json({ order: await loadOrder(id) });
});

/**
 * Partial fulfilment: HQ sets how many packs of each line it can supply now. The order keeps those quantities and
 * the remainder moves to a new linked back-order ("pending stock") the dealer can see; HQ releases it to the
 * factory when stock is back. The back-order keeps its value reserved against the dealer's credit, so releasing it
 * later never trips the credit limit. Setting every line to 0 parks the whole order as a back-order.
 */
adminOrdersRouter.post('/:id/split', requirePermission('orders', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    items: z.array(z.object({ itemId: z.string().uuid(), fulfilQuantity: z.number().int().min(0) })).min(1).max(100),
    note: z.string().trim().max(500).optional(),
  }).parse(req.body);

  const result = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT id, order_number, dealer_id, status, subtotal, tax_gst, freight, grand_total, payment_terms, delivery_address
       FROM factory_orders WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const o = rows[0];
    if (!o) throw new HttpError(404, 'not_found', 'Order not found');
    if (!['submitted', 'processing'].includes(o.status)) {
      throw new HttpError(409, 'invalid_transition', `Quantities can only be changed before dispatch (this order is ${o.status})`);
    }
    await c.query(`SELECT id FROM dealers WHERE id = $1 FOR UPDATE`, [o.dealer_id]);
    const items = (await c.query(`SELECT id, product_id, quantity, unit_price FROM factory_order_items WHERE order_id = $1`, [id])).rows;
    const want = new Map(body.items.map((i) => [i.itemId, i.fulfilQuantity]));
    for (const k of want.keys()) if (!items.some((i) => i.id === k)) throw new HttpError(400, 'validation_error', 'items: Unknown order line');

    const keep: { id: string; quantity: number; unit_price: number }[] = [];
    const pending: { product_id: string; quantity: number; unit_price: number }[] = [];
    for (const it of items) {
      const now = want.get(it.id) ?? it.quantity;
      if (now > it.quantity) throw new HttpError(400, 'validation_error', 'items: Cannot fulfil more than the dealer ordered');
      if (now > 0) keep.push({ id: it.id, quantity: now, unit_price: it.unit_price });
      if (it.quantity - now > 0) pending.push({ product_id: it.product_id, quantity: it.quantity - now, unit_price: it.unit_price });
    }
    if (!pending.length) throw new HttpError(400, 'validation_error', 'items: Nothing to move to pending — reduce at least one quantity');

    // Everything pending: the order itself waits for stock; amounts and ledger do not change.
    if (!keep.length) {
      await c.query(`UPDATE factory_orders SET status = 'backorder', revision_note = $2 WHERE id = $1`, [id, body.note ?? null]);
      await auditFromReq(req, { action: 'order.backorder', entityType: 'factory_order', entityId: id, metadata: { note: body.note } }, c);
      return { orderId: id, backorderId: id };
    }

    const paise = (n: number) => Math.round(n * 100);
    const keptSubPaise = keep.reduce((a, l) => a + paise(l.unit_price) * l.quantity, 0);
    const pendSubPaise = pending.reduce((a, l) => a + paise(l.unit_price) * l.quantity, 0);
    // Orders placed before GST/freight were dropped keep their tax split pro rata; freight stays on the first shipment.
    const oldTaxPaise = paise(o.tax_gst);
    const keptTaxPaise = Math.round((oldTaxPaise * keptSubPaise) / (keptSubPaise + pendSubPaise));
    const pendTaxPaise = oldTaxPaise - keptTaxPaise;
    const keptGrand = (keptSubPaise + keptTaxPaise + paise(o.freight)) / 100;
    const pendGrand = (pendSubPaise + pendTaxPaise) / 100;

    const n = (await c.query(`SELECT COUNT(*)::int AS n FROM factory_orders WHERE backorder_of = $1`, [id])).rows[0].n;
    const boNumber = `${o.order_number}-B${n + 1}`;
    const bo = await c.query(
      `INSERT INTO factory_orders (order_number, dealer_id, subtotal, tax_gst, freight, grand_total, payment_terms, delivery_address,
         status, backorder_of, revision_note)
       VALUES ($1,$2,$3,$4,0,$5,$6,$7,'backorder',$8,$9) RETURNING id`,
      [boNumber, o.dealer_id, pendSubPaise / 100, pendTaxPaise / 100, pendGrand, o.payment_terms, o.delivery_address, id, body.note ?? null],
    );
    const boId: string = bo.rows[0].id;
    await c.query(
      `INSERT INTO factory_order_items (order_id, product_id, quantity, unit_price)
       SELECT $1, p, q, u FROM unnest($2::uuid[], $3::int[], $4::numeric[]) AS t(p, q, u)`,
      [boId, pending.map((l) => l.product_id), pending.map((l) => l.quantity), pending.map((l) => l.unit_price)],
    );
    await c.query(`DELETE FROM factory_order_items WHERE order_id = $1 AND NOT (id = ANY($2::uuid[]))`, [id, keep.map((l) => l.id)]);
    for (const l of keep) await c.query(`UPDATE factory_order_items SET quantity = $2 WHERE id = $1`, [l.id, l.quantity]);
    await c.query(`UPDATE factory_orders SET subtotal = $2, tax_gst = $3, grand_total = $4, revision_note = $5 WHERE id = $1`,
      [id, keptSubPaise / 100, keptTaxPaise / 100, keptGrand, body.note ?? null]);

    // Ledger: the bill shrinks and the back-order becomes its own bill, so the dealer's exposure is unchanged.
    await releaseBillAllocations(c, id, keptGrand);
    await postLedger(c, { dealerId: o.dealer_id, type: 'order_revision', amount: -pendGrand, referenceId: id, referenceNo: o.order_number,
      description: `Order ${o.order_number} reduced · balance moved to pending back-order ${boNumber}`, createdBy: req.admin!.id });
    await postLedger(c, { dealerId: o.dealer_id, type: 'order', amount: pendGrand, referenceId: boId, referenceNo: boNumber,
      description: `Back-order ${boNumber} (pending stock from ${o.order_number})`, createdBy: req.admin!.id });
    await auditFromReq(req, { action: 'order.split', entityType: 'factory_order', entityId: id,
      metadata: { backorder: boNumber, kept: keptGrand, pending: pendGrand, note: body.note } }, c);
    return { orderId: id, backorderId: boId };
  });
  res.status(201).json({ order: await loadOrder(result.orderId), backorder: await loadOrder(result.backorderId) });
});
