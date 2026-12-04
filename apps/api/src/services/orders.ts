import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { pool, type Queryable } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { toPaise } from '../lib/export.js';
import { postLedger } from './ledger.js';

export interface CartItem { productId: string; quantity: number }

export interface PricedOrder {
  lines: { productId: string; sku: string; name: string; packSize: string; unit: string; packVolume: number; quantity: number; unitPrice: number; lineTotal: number }[];
  subtotal: number;
  taxGst: number;
  freight: number;
  grandTotal: number;
  totalVolume: { litres: number; kg: number };
}

/** Prices a cart at current dealer prices. The order total is the dealer-price subtotal (no GST or freight lines). */
export async function priceCart(q: Queryable, items: CartItem[]): Promise<PricedOrder> {
  const merged = new Map<string, number>();
  for (const it of items) merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.quantity);
  const ids = [...merged.keys()];
  const { rows } = await q.query(
    `SELECT id, sku, name, pack_size, unit, pack_volume_litres, dealer_price, active FROM products WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const lines: PricedOrder['lines'] = [];
  let subtotalPaise = 0;
  const volume = { litres: 0, kg: 0 };
  for (const [productId, quantity] of merged) {
    const p = byId.get(productId);
    if (!p) throw new HttpError(404, 'product_not_found', 'One of the products no longer exists');
    if (!p.active) throw new HttpError(422, 'product_inactive', `${p.sku} is no longer available for ordering`);
    if (quantity > 10_000) throw new HttpError(422, 'quantity_too_large', `Maximum 10,000 packs of ${p.sku} per order`);
    const linePaise = toPaise(p.dealer_price) * quantity;
    subtotalPaise += linePaise;
    if (p.unit === 'Kg') volume.kg += quantity * p.pack_volume_litres;
    else volume.litres += quantity * p.pack_volume_litres;
    lines.push({ productId, sku: p.sku, name: p.name, packSize: p.pack_size, unit: p.unit, packVolume: p.pack_volume_litres,
      quantity, unitPrice: p.dealer_price, lineTotal: linePaise / 100 });
  }
  return {
    lines,
    subtotal: subtotalPaise / 100,
    taxGst: 0,
    freight: 0,
    grandTotal: subtotalPaise / 100,
    totalVolume: volume,
  };
}

export async function nextOrderNumber(q: Queryable): Promise<string> {
  const { rows } = await q.query(
    `SELECT 'ORD-' || to_char(NOW() AT TIME ZONE $1, 'YYMM') || '-' || nextval('factory_order_seq') AS n`,
    [config.timezone],
  );
  return rows[0].n;
}

/** Places a factory order: locks the dealer row so concurrent orders cannot overspend the credit limit. */
export async function placeOrder(
  c: PoolClient,
  dealerId: string,
  input: { items: CartItem[]; deliveryAddress: string; paymentTerms?: string; repeatOf?: string | null },
  ip: string | null,
) {
  const d = await c.query(`SELECT id, name, status, credit_available FROM dealers WHERE id = $1 FOR UPDATE`, [dealerId]);
  const dealer = d.rows[0];
  if (!dealer || dealer.status !== 'active') throw new HttpError(403, 'dealer_on_hold', 'Your dealer account is on hold. New orders are blocked.');

  const priced = await priceCart(c, input.items);
  if (priced.grandTotal > dealer.credit_available) {
    throw new HttpError(422, 'credit_limit_exceeded', 'Order total exceeds your available credit.', {
      creditAvailable: dealer.credit_available,
      grandTotal: priced.grandTotal,
      shortfall: Math.round((priced.grandTotal - dealer.credit_available) * 100) / 100,
    });
  }
  const orderNumber = await nextOrderNumber(c);
  const o = await c.query(
    `INSERT INTO factory_orders (order_number, dealer_id, subtotal, tax_gst, freight, grand_total, payment_terms, delivery_address, repeat_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [orderNumber, dealerId, priced.subtotal, priced.taxGst, priced.freight, priced.grandTotal, input.paymentTerms ?? config.orders.defaultPaymentTerms, input.deliveryAddress, input.repeatOf ?? null],
  );
  const orderId: string = o.rows[0].id;
  await c.query(
    `INSERT INTO factory_order_items (order_id, product_id, quantity, unit_price)
     SELECT $1, p, q, u FROM unnest($2::uuid[], $3::int[], $4::numeric[]) AS t(p, q, u)`,
    [orderId, priced.lines.map((l) => l.productId), priced.lines.map((l) => l.quantity), priced.lines.map((l) => l.unitPrice)],
  );
  await postLedger(c, { dealerId, type: 'order', amount: priced.grandTotal, referenceId: orderId, referenceNo: orderNumber, description: `Factory order ${orderNumber}` });
  await audit({ actorId: dealerId, actorRole: 'dealer', action: 'order.create', entityType: 'factory_order', entityId: orderId, ip,
    metadata: { orderNumber, grandTotal: priced.grandTotal, repeatOf: input.repeatOf ?? null } }, c);
  return orderId;
}

export const ORDER_SELECT = `SELECT o.id, o.order_number AS "orderNumber", o.dealer_id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode",
  d.city AS "dealerCity", o.subtotal, o.tax_gst AS "taxGst", o.freight, o.grand_total AS "grandTotal", o.payment_terms AS "paymentTerms",
  o.delivery_address AS "deliveryAddress", o.status, o.dispatch_docket AS "dispatchDocket", o.carrier, o.cancel_reason AS "cancelReason",
  o.created_at AS "createdAt", o.processing_at AS "processingAt", o.dispatched_at AS "dispatchedAt", o.delivered_at AS "deliveredAt",
  o.cancelled_at AS "cancelledAt", o.repeat_of AS "repeatOf", o.released_at AS "releasedAt", o.revision_note AS "revisionNote",
  o.backorder_of AS "backorderOf", (SELECT p.order_number FROM factory_orders p WHERE p.id = o.backorder_of) AS "backorderOfNumber",
  (SELECT json_agg(json_build_object('id', b.id, 'orderNumber', b.order_number, 'status', b.status, 'grandTotal', b.grand_total) ORDER BY b.created_at)
     FROM factory_orders b WHERE b.backorder_of = o.id) AS backorders,
  (SELECT COUNT(*)::int FROM factory_order_items i WHERE i.order_id = o.id) AS "lineCount"
  FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id`;

export async function loadOrder(id: string, dealerId?: string) {
  const { rows } = await pool.query(`${ORDER_SELECT} WHERE o.id = $1 AND ($2::uuid IS NULL OR o.dealer_id = $2)`, [id, dealerId ?? null]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Order not found');
  const items = await pool.query(
    `SELECT i.id, i.product_id AS "productId", p.sku, p.name, p.pack_size AS "packSize", p.unit, p.pack_volume_litres AS "packVolume",
            i.quantity, i.unit_price AS "unitPrice", (i.quantity * i.unit_price) AS "lineTotal", p.color_swatch AS "colorSwatch"
     FROM factory_order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1 ORDER BY p.sku`,
    [id],
  );
  return { ...rows[0], items: items.rows };
}
