import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';
import { postLedger } from '../services/ledger.js';
import { loadOrder, ORDER_SELECT } from '../services/orders.js';

export const adminOrdersRouter = Router();

const FLOW = ['submitted', 'processing', 'dispatched', 'delivered'] as const;
type Status = (typeof FLOW)[number] | 'cancelled';

adminOrdersRouter.get('/', requirePermission('orders', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum(['submitted', 'processing', 'dispatched', 'delivered', 'cancelled', 'open', 'all']).default('all'),
    search: z.string().trim().max(80).optional(),
    dealerId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status === 'open') where.push(`o.status IN ('submitted', 'processing', 'dispatched')`);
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
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [list, total, counts] = await Promise.all([
    pool.query(`${ORDER_SELECT} ${w} ORDER BY o.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize]),
    pool.query(`SELECT COUNT(*)::int AS n FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id ${w}`, params),
    pool.query(`SELECT status, COUNT(*)::int AS n, COALESCE(SUM(grand_total), 0) AS value FROM factory_orders GROUP BY status`),
  ]);
  res.json({ orders: list.rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize, statusCounts: counts.rows });
});

adminOrdersRouter.get('/:id', requirePermission('orders', 'view'), async (req, res) => {
  res.json({ order: await loadOrder(z.string().uuid().parse(req.params.id)) });
});

/**
 * Lifecycle: submitted → processing → dispatched → delivered (forward only; steps may be skipped).
 * Dispatch needs the docket / LR number. Cancelling is possible until dispatch and releases the dealer's credit.
 */
adminOrdersRouter.patch('/:id', requirePermission('orders', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    status: z.enum(['processing', 'dispatched', 'delivered', 'cancelled']),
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
      if (!['submitted', 'processing'].includes(from)) throw new HttpError(409, 'invalid_transition', `A ${from} order cannot be cancelled`);
      if (!body.cancelReason) throw new HttpError(400, 'validation_error', 'cancelReason: A reason is required to cancel an order');
      await c.query(`UPDATE factory_orders SET status = 'cancelled', cancelled_at = NOW(), cancel_reason = $2 WHERE id = $1`, [id, body.cancelReason]);
      await postLedger(c, { dealerId: o.dealer_id, type: 'order_cancel', amount: -o.grand_total, referenceId: id, referenceNo: o.order_number,
        description: `Order ${o.order_number} cancelled`, createdBy: req.admin!.id });
    } else {
      if (from === 'cancelled' || FLOW.indexOf(to) <= FLOW.indexOf(from as (typeof FLOW)[number])) {
        throw new HttpError(409, 'invalid_transition', `Cannot move a ${from} order to ${to}`);
      }
      const docket = body.dispatchDocket ?? o.dispatch_docket;
      if (FLOW.indexOf(to) >= FLOW.indexOf('dispatched') && !docket) {
        throw new HttpError(400, 'validation_error', 'dispatchDocket: The dispatch docket / LR number is required to dispatch');
      }
      await c.query(
        `UPDATE factory_orders SET status = $2::factory_order_status, dispatch_docket = $3, carrier = COALESCE($4, carrier),
           processing_at = CASE WHEN processing_at IS NULL THEN NOW() ELSE processing_at END,
           dispatched_at = CASE WHEN $2::text IN ('dispatched', 'delivered') AND dispatched_at IS NULL THEN NOW() ELSE dispatched_at END,
           delivered_at = CASE WHEN $2::text = 'delivered' THEN NOW() ELSE delivered_at END
         WHERE id = $1`,
        [id, to, docket ?? null, body.carrier ?? null],
      );
    }
    await auditFromReq(req, { action: 'order.status', entityType: 'factory_order', entityId: id,
      metadata: { from, to, docket: body.dispatchDocket, reason: body.cancelReason } }, c);
  });
  res.json({ order: await loadOrder(id) });
});
