import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { movePoints } from './wallet.js';

export const LS_PRODUCT_SELECT = `
  SELECT id, name, category, points_price AS "pointsPrice", stock, tag, image_url AS "imageUrl", description,
         specifications, rating, active, archived_at AS "archivedAt", created_at AS "createdAt", updated_at AS "updatedAt"
  FROM life_store_products`;

export const REWARD_ORDER_SELECT = `
  SELECT o.id, o.order_number AS "orderNumber", o.status, o.total_points AS "totalPoints",
         o.shipping_address AS "shippingAddress", o.pincode, o.recipient_name AS "recipientName", o.recipient_phone AS "recipientPhone",
         o.carrier, o.tracking_number AS "trackingNumber", o.cancel_reason AS "cancelReason",
         o.created_at AS "createdAt", o.processing_at AS "processingAt", o.dispatched_at AS "dispatchedAt",
         o.delivered_at AS "deliveredAt", o.cancelled_at AS "cancelledAt",
         p.id AS "painterId", p.name AS "painterName", p.phone AS "painterPhone", p.city AS "painterCity",
         COALESCE((SELECT json_agg(json_build_object(
             'productId', i.life_store_product_id, 'name', lp.name, 'category', lp.category, 'imageUrl', lp.image_url,
             'quantity', i.quantity, 'pointsPrice', i.points_price, 'lineTotal', i.quantity * i.points_price) ORDER BY lp.name)
           FROM reward_order_items i JOIN life_store_products lp ON lp.id = i.life_store_product_id
           WHERE i.reward_order_id = o.id), '[]') AS items
  FROM reward_orders o JOIN painters p ON p.id = o.painter_id`;

export async function loadRewardOrder(id: string, q: Queryable = pool) {
  const { rows } = await q.query(`${REWARD_ORDER_SELECT} WHERE o.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Order not found');
  return rows[0];
}

export interface CheckoutInput {
  items: { productId: string; quantity: number }[];
  recipientName: string;
  recipientPhone: string;
  shippingAddress: string;
  pincode: string;
}

async function nextOrderNumber(q: Queryable): Promise<string> {
  const { rows } = await q.query(
    `SELECT to_char(NOW() AT TIME ZONE $1, 'YYMM') AS ym, nextval('reward_order_seq') AS n`,
    [config.timezone],
  );
  return `LS-${rows[0].ym}-${rows[0].n}`;
}

/**
 * PRD §7.4: one transaction checks reward_points >= total and stock >= qty for every line, then
 * deducts points and decrements stock. Painter and product rows are locked (products in id order,
 * so two carts sharing items cannot deadlock) for the whole transaction.
 */
export async function checkout(painterId: string, input: CheckoutInput) {
  // Merge duplicate lines so the stock check sees the real quantity per product.
  const qty = new Map<string, number>();
  for (const it of input.items) qty.set(it.productId, (qty.get(it.productId) ?? 0) + it.quantity);
  const ids = [...qty.keys()].sort();

  const orderId = await withTransaction(async (c) => {
    const p = await c.query(`SELECT id, status, kyc_status FROM painters WHERE id = $1 FOR UPDATE`, [painterId]);
    const painter = p.rows[0];
    if (!painter || painter.status !== 'active') throw new HttpError(403, 'painter_on_hold', 'Your account is on hold. Please contact your dealer.');
    if (painter.kyc_status === 'rejected') throw new HttpError(403, 'kyc_rejected', 'Your KYC was rejected. Please contact your dealer.');

    const prod = await c.query(
      `SELECT id, name, points_price, stock, active, archived_at FROM life_store_products WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const byId = new Map(prod.rows.map((r) => [r.id as string, r]));
    let total = 0;
    const unavailable: { productId: string; name?: string; reason: string; stock?: number; requested?: number }[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      const want = qty.get(id)!;
      if (!r || !r.active || r.archived_at) unavailable.push({ productId: id, name: r?.name, reason: 'not_available' });
      else if (r.stock < want) unavailable.push({ productId: id, name: r.name, reason: 'out_of_stock', stock: r.stock, requested: want });
      else total += r.points_price * want;
    }
    if (unavailable.length) {
      throw new HttpError(409, 'stock_unavailable', 'Some items are no longer available in the quantity requested', { items: unavailable });
    }

    const number = await nextOrderNumber(c);
    const o = await c.query(
      `INSERT INTO reward_orders (order_number, painter_id, total_points, shipping_address, pincode, recipient_name, recipient_phone)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [number, painterId, total, input.shippingAddress, input.pincode, input.recipientName, input.recipientPhone],
    );
    const id = o.rows[0].id as string;
    for (const pid of ids) {
      const r = byId.get(pid)!;
      await c.query(`UPDATE life_store_products SET stock = stock - $2, updated_at = NOW() WHERE id = $1`, [pid, qty.get(pid)]);
      await c.query(
        `INSERT INTO reward_order_items (reward_order_id, life_store_product_id, quantity, points_price) VALUES ($1, $2, $3, $4)`,
        [id, pid, qty.get(pid), r.points_price],
      );
    }
    const itemCount = [...qty.values()].reduce((a, b) => a + b, 0);
    await movePoints(c, {
      painterId, delta: -total, type: 'life_store_redeem', referenceId: id,
      description: `Life Store order ${number} · ${itemCount} item${itemCount === 1 ? '' : 's'}`,
    });
    // Remember the address for the next checkout.
    await c.query(`UPDATE painters SET address = $2, pincode = $3 WHERE id = $1`, [painterId, input.shippingAddress, input.pincode]);
    return id;
  });
  return loadRewardOrder(orderId);
}

export const REWARD_FLOW = ['confirmed', 'processing', 'dispatched', 'delivered'] as const;

/** Forward-only fulfilment; dispatch needs carrier + tracking; cancelling before dispatch refunds points and restores stock. */
export async function updateRewardOrder(
  id: string,
  body: { status: 'processing' | 'dispatched' | 'delivered' | 'cancelled'; carrier?: string; trackingNumber?: string; cancelReason?: string },
  adminId: string,
) {
  return withTransaction(async (c) => {
    const { rows } = await c.query(`SELECT id, order_number, painter_id, status, total_points, carrier, tracking_number FROM reward_orders WHERE id = $1 FOR UPDATE`, [id]);
    const o = rows[0];
    if (!o) throw new HttpError(404, 'not_found', 'Order not found');
    const from = o.status as string;

    if (body.status === 'cancelled') {
      if (!['confirmed', 'processing'].includes(from)) throw new HttpError(409, 'invalid_transition', `A ${from} order cannot be cancelled`);
      if (!body.cancelReason) throw new HttpError(400, 'validation_error', 'cancelReason: A reason is required to cancel an order');
      await c.query(`UPDATE reward_orders SET status = 'cancelled', cancelled_at = NOW(), cancel_reason = $2, updated_by = $3 WHERE id = $1`, [id, body.cancelReason, adminId]);
      const items = await c.query(`SELECT life_store_product_id AS pid, quantity FROM reward_order_items WHERE reward_order_id = $1 ORDER BY life_store_product_id`, [id]);
      for (const it of items.rows) {
        await c.query(`UPDATE life_store_products SET stock = stock + $2, updated_at = NOW() WHERE id = $1`, [it.pid, it.quantity]);
      }
      await movePoints(c, { painterId: o.painter_id, delta: o.total_points, type: 'life_store_refund', referenceId: id,
        description: `Refund · Life Store order ${o.order_number} cancelled` });
      return { from, to: 'cancelled', orderNumber: o.order_number as string };
    }

    const fi = REWARD_FLOW.indexOf(from as (typeof REWARD_FLOW)[number]);
    const ti = REWARD_FLOW.indexOf(body.status);
    if (fi < 0 || ti <= fi) throw new HttpError(409, 'invalid_transition', `Cannot move a ${from} order to ${body.status}`);
    const carrier = body.carrier ?? o.carrier;
    const tracking = body.trackingNumber ?? o.tracking_number;
    if (ti >= 2 && (!carrier || !tracking)) {
      throw new HttpError(400, 'validation_error', 'carrier and trackingNumber are required to dispatch an order');
    }
    await c.query(
      `UPDATE reward_orders SET status = $2::reward_order_status, carrier = $3, tracking_number = $4, updated_by = $5,
         processing_at = CASE WHEN $6 >= 1 THEN COALESCE(processing_at, NOW()) ELSE processing_at END,
         dispatched_at = CASE WHEN $6 >= 2 THEN COALESCE(dispatched_at, NOW()) ELSE dispatched_at END,
         delivered_at  = CASE WHEN $6 >= 3 THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END
       WHERE id = $1`,
      [id, body.status, carrier ?? null, tracking ?? null, adminId, ti],
    );
    return { from, to: body.status, orderNumber: o.order_number as string };
  });
}
