import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { pool, type Queryable } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { toPaise } from '../lib/export.js';
import { unitMeasure } from './catalog.js';
import { postLedger } from './ledger.js';

/** Who did something to an order: the dealer from the app, a salesman or HQ staff from the portal. */
export interface OrderActor { type: 'dealer' | 'salesman' | 'admin'; id: string; name: string }

/** The signed-in staff member as an order actor (salesmen are told apart from HQ). */
export const staffActor = (admin: { id: string; name: string; is_salesman: boolean }): OrderActor =>
  ({ type: admin.is_salesman ? 'salesman' : 'admin', id: admin.id, name: admin.name });

export async function orderEvent(q: Queryable, orderId: string, event: string, actor: OrderActor | null, details?: unknown) {
  await q.query(
    `INSERT INTO factory_order_events (order_id, event, actor_type, actor_id, actor_name, details) VALUES ($1,$2,$3,$4,$5,$6)`,
    [orderId, event, actor?.type ?? 'system', actor?.id ?? null, actor?.name ?? null, details === undefined ? null : JSON.stringify(details)],
  );
}

export interface CartItem { productId: string; quantity: number }

export interface PricedOrder {
  lines: { productId: string; sku: string; name: string; base: string | null; packSize: string; unit: string; packVolume: number; quantity: number; unitPrice: number; lineTotal: number }[];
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
    `SELECT id, sku, name, base, pack_size, unit, pack_volume_litres, dealer_price, active FROM products WHERE id = ANY($1::uuid[])`,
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
    const measure = unitMeasure(p.unit);
    if (measure === 'kg') volume.kg += quantity * p.pack_volume_litres;
    else if (measure === 'litres') volume.litres += quantity * p.pack_volume_litres;
    lines.push({ productId, sku: p.sku, name: p.name, base: p.base, packSize: p.pack_size, unit: p.unit, packVolume: p.pack_volume_litres,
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
  placedBy?: OrderActor,
) {
  const d = await c.query(`SELECT id, name, status, credit_available FROM dealers WHERE id = $1 FOR UPDATE`, [dealerId]);
  const dealer = d.rows[0];
  if (!dealer) throw new HttpError(404, 'not_found', 'Dealer not found');
  if (dealer.status !== 'active') {
    throw new HttpError(403, 'dealer_on_hold', placedBy && placedBy.type !== 'dealer'
      ? `${dealer.name} is on hold. New orders are blocked.` : 'Your dealer account is on hold. New orders are blocked.');
  }
  const actor: OrderActor = placedBy ?? { type: 'dealer', id: dealerId, name: dealer.name };

  const priced = await priceCart(c, input.items);
  if (priced.grandTotal > dealer.credit_available) {
    throw new HttpError(422, 'credit_limit_exceeded', actor.type === 'dealer' ? 'Order total exceeds your available credit.' : `Order total exceeds ${dealer.name}'s available credit.`, {
      creditAvailable: dealer.credit_available,
      grandTotal: priced.grandTotal,
      shortfall: Math.round((priced.grandTotal - dealer.credit_available) * 100) / 100,
    });
  }
  const orderNumber = await nextOrderNumber(c);
  const o = await c.query(
    `INSERT INTO factory_orders (order_number, dealer_id, subtotal, tax_gst, freight, grand_total, payment_terms, delivery_address, repeat_of,
       placed_by_type, placed_by_id, placed_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [orderNumber, dealerId, priced.subtotal, priced.taxGst, priced.freight, priced.grandTotal, input.paymentTerms ?? config.orders.defaultPaymentTerms,
      input.deliveryAddress, input.repeatOf ?? null, actor.type, actor.id, actor.name],
  );
  const orderId: string = o.rows[0].id;
  await c.query(
    `INSERT INTO factory_order_items (order_id, product_id, quantity, unit_price, added_by_type, added_by_id, added_by_name)
     SELECT $1, p, q, u, $5, $6, $7 FROM unnest($2::uuid[], $3::int[], $4::numeric[]) AS t(p, q, u)`,
    [orderId, priced.lines.map((l) => l.productId), priced.lines.map((l) => l.quantity), priced.lines.map((l) => l.unitPrice), actor.type, actor.id, actor.name],
  );
  await postLedger(c, { dealerId, type: 'order', amount: priced.grandTotal, referenceId: orderId, referenceNo: orderNumber, description: `Factory order ${orderNumber}`,
    createdBy: actor.type === 'dealer' ? null : actor.id });
  await orderEvent(c, orderId, 'placed', actor, { grandTotal: priced.grandTotal, lines: priced.lines.length, repeatOf: input.repeatOf ?? null });
  await audit({ actorId: actor.id, actorRole: actor.type === 'dealer' ? 'dealer' : 'admin', action: 'order.create', entityType: 'factory_order', entityId: orderId, ip,
    metadata: { orderNumber, grandTotal: priced.grandTotal, repeatOf: input.repeatOf ?? null, placedBy: actor.type, dealerId } }, c);
  return orderId;
}

/**
 * Adds products to an order that has not been dispatched yet (the dealer called in for two more items, or the
 * salesman / HQ added stock). New lines are kept apart from the original ones with who added them and when; the
 * order total and the dealer's bill grow by the added value. `unitPrice` defaults to today's dealer price; only
 * staff may set another price. Dealers and salesmen stay within the dealer's available credit; HQ may go over it.
 */
export async function addOrderItems(
  c: PoolClient,
  orderId: string,
  input: { items: (CartItem & { unitPrice?: number })[]; note?: string | null },
  actor: OrderActor,
  ip: string | null,
) {
  const { rows } = await c.query(
    `SELECT id, order_number, dealer_id, status, subtotal, tax_gst, freight, grand_total FROM factory_orders WHERE id = $1 FOR UPDATE`,
    [orderId],
  );
  const o = rows[0];
  if (!o || (actor.type === 'dealer' && o.dealer_id !== actor.id)) throw new HttpError(404, 'not_found', 'Order not found');
  if (!['submitted', 'processing', 'backorder'].includes(o.status)) {
    throw new HttpError(409, 'order_locked', `Products can only be added before dispatch (this order is ${o.status})`);
  }
  const d = await c.query(`SELECT name, status, credit_available FROM dealers WHERE id = $1 FOR UPDATE`, [o.dealer_id]);
  if (d.rows[0].status !== 'active') throw new HttpError(403, 'dealer_on_hold', `${d.rows[0].name} is on hold. Orders cannot be changed.`);

  const priced = await priceCart(c, input.items.map(({ productId, quantity }) => ({ productId, quantity })));
  const custom = new Map(input.items.filter((i) => i.unitPrice !== undefined).map((i) => [i.productId, i.unitPrice!]));
  if (custom.size && actor.type === 'dealer') throw new HttpError(403, 'forbidden', 'Prices are set by Orion');
  const lines = priced.lines.map((l) => {
    const unitPrice = custom.get(l.productId) ?? l.unitPrice;
    return { ...l, unitPrice, lineTotal: Math.round(toPaise(unitPrice) * l.quantity) / 100 };
  });
  const addPaise = lines.reduce((a, l) => a + toPaise(l.unitPrice) * l.quantity, 0);
  const added = addPaise / 100;
  if (added <= 0) throw new HttpError(400, 'validation_error', 'items: The added products have no value');
  if (actor.type !== 'admin' && added > Number(d.rows[0].credit_available)) {
    throw new HttpError(422, 'credit_limit_exceeded', `Adding ${added.toFixed(2)} exceeds ${actor.type === 'dealer' ? 'your' : `${d.rows[0].name}'s`} available credit.`, {
      creditAvailable: d.rows[0].credit_available, grandTotal: added, shortfall: Math.round((added - Number(d.rows[0].credit_available)) * 100) / 100,
    });
  }
  await c.query(
    `INSERT INTO factory_order_items (order_id, product_id, quantity, unit_price, is_addition, added_by_type, added_by_id, added_by_name, addition_note)
     SELECT $1, p, q, u, TRUE, $5, $6, $7, $8 FROM unnest($2::uuid[], $3::int[], $4::numeric[]) AS t(p, q, u)`,
    [orderId, lines.map((l) => l.productId), lines.map((l) => l.quantity), lines.map((l) => l.unitPrice), actor.type, actor.id, actor.name, input.note ?? null],
  );
  const subtotal = (toPaise(o.subtotal) + addPaise) / 100;
  const grand = (toPaise(o.grand_total) + addPaise) / 100;
  await c.query(`UPDATE factory_orders SET subtotal = $2, grand_total = $3 WHERE id = $1`, [orderId, subtotal, grand]);
  // The bill grows; posted as a revision so the order's original ledger line stays as it was.
  await postLedger(c, { dealerId: o.dealer_id, type: 'order_revision', amount: added, referenceId: orderId, referenceNo: o.order_number,
    description: `Order ${o.order_number} · ${lines.length} product${lines.length === 1 ? '' : 's'} added by ${actor.name} (${actor.type})`,
    createdBy: actor.type === 'dealer' ? null : actor.id });
  const summary = lines.map((l) => ({ sku: l.sku, name: l.name, base: l.base, packSize: l.packSize, quantity: l.quantity, unitPrice: l.unitPrice }));
  await orderEvent(c, orderId, 'items_added', actor, { items: summary, added, newTotal: grand, note: input.note ?? null });
  await audit({ actorId: actor.id, actorRole: actor.type === 'dealer' ? 'dealer' : 'admin', action: 'order.items_added', entityType: 'factory_order',
    entityId: orderId, ip, metadata: { orderNumber: o.order_number, added, items: summary, by: actor.type } }, c);
  return { added, grandTotal: grand };
}

export const ORDER_SELECT = `SELECT o.id, o.order_number AS "orderNumber", o.dealer_id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode",
  d.city AS "dealerCity", o.subtotal, o.tax_gst AS "taxGst", o.freight, o.grand_total AS "grandTotal", o.payment_terms AS "paymentTerms",
  o.delivery_address AS "deliveryAddress", o.status, o.dispatch_docket AS "dispatchDocket", o.carrier, o.cancel_reason AS "cancelReason",
  o.created_at AS "createdAt", o.processing_at AS "processingAt", o.dispatched_at AS "dispatchedAt", o.delivered_at AS "deliveredAt",
  o.cancelled_at AS "cancelledAt", o.repeat_of AS "repeatOf", o.released_at AS "releasedAt", o.revision_note AS "revisionNote",
  o.backorder_of AS "backorderOf", o.placed_by_type AS "placedByType", o.placed_by_name AS "placedByName",
  o.delivery_confirmed_at AS "deliveryConfirmedAt", o.delivery_confirmed_via AS "deliveryConfirmedVia",
  o.delivery_confirmed_by_type AS "deliveryConfirmedByType", o.delivery_confirmed_by_name AS "deliveryConfirmedByName",
  o.delivery_receiver_name AS "deliveryReceiverName", o.delivery_note AS "deliveryNote",
  (SELECT COUNT(*)::int FROM factory_order_items i WHERE i.order_id = o.id AND i.is_addition) AS "additionCount", (SELECT p.order_number FROM factory_orders p WHERE p.id = o.backorder_of) AS "backorderOfNumber",
  (SELECT json_agg(json_build_object('id', b.id, 'orderNumber', b.order_number, 'status', b.status, 'grandTotal', b.grand_total) ORDER BY b.created_at)
     FROM factory_orders b WHERE b.backorder_of = o.id) AS backorders,
  (SELECT COUNT(*)::int FROM factory_order_items i WHERE i.order_id = o.id) AS "lineCount"
  FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id`;

export async function loadOrder(id: string, dealerId?: string, opts: { signature?: boolean } = {}) {
  const { rows } = await pool.query(`${ORDER_SELECT} WHERE o.id = $1 AND ($2::uuid IS NULL OR o.dealer_id = $2)`, [id, dealerId ?? null]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Order not found');
  const [items, events, sig] = await Promise.all([
    pool.query(
      `SELECT i.id, i.product_id AS "productId", p.sku, p.name, p.base, p.pack_size AS "packSize", p.unit, p.pack_volume_litres AS "packVolume",
              i.quantity, i.unit_price AS "unitPrice", (i.quantity * i.unit_price) AS "lineTotal", p.color_swatch AS "colorSwatch",
              i.is_addition AS "isAddition", i.added_by_type AS "addedByType", i.added_by_name AS "addedByName", i.added_at AS "addedAt",
              i.addition_note AS "additionNote"
       FROM factory_order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1 ORDER BY i.is_addition, i.added_at, p.sku`,
      [id],
    ),
    pool.query(
      `SELECT id, event, actor_type AS "actorType", actor_name AS "actorName", details, created_at AS "createdAt"
       FROM factory_order_events WHERE order_id = $1 ORDER BY created_at, id`,
      [id],
    ),
    opts.signature ? pool.query(`SELECT delivery_signature FROM factory_orders WHERE id = $1`, [id]) : Promise.resolve(null),
  ]);
  return { ...rows[0], items: items.rows, events: events.rows, ...(sig ? { deliverySignature: sig.rows[0]?.delivery_signature ?? null } : {}) };
}
