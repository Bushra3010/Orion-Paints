import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { sendTextSms } from '../lib/sms.js';
import { orderEvent, type OrderActor } from './orders.js';

/**
 * Delivery confirmation. HQ marks an order dispatched (docket / LR); only the dealer can then confirm the goods
 * arrived, from their own login, acknowledged with an OTP sent to their registered mobile or a signature drawn on
 * the phone. Dispatch never makes an order delivered by itself. HQ may record a delivery on the dealer's behalf
 * (e.g. confirmed on a call) with a note, which is shown as such.
 */

const OTP_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const hashOtp = (orderId: string, otp: string) => createHmac('sha256', config.otpSecret).update(`delivery:${orderId}:${otp}`).digest('hex');
/** A drawn signature as a PNG data URL, capped at ~300 KB. */
export const SIGNATURE_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
export const SIGNATURE_MAX = 400_000;

async function dispatchedOrder(orderId: string, dealerId: string) {
  const { rows } = await pool.query(
    `SELECT o.id, o.order_number, o.status, d.phone, d.name FROM factory_orders o JOIN dealers d ON d.id = o.dealer_id
     WHERE o.id = $1 AND o.dealer_id = $2`,
    [orderId, dealerId],
  );
  const o = rows[0];
  if (!o) throw new HttpError(404, 'not_found', 'Order not found');
  if (o.status === 'delivered') throw new HttpError(409, 'already_delivered', 'This order is already confirmed as received');
  if (o.status !== 'dispatched') throw new HttpError(409, 'not_dispatched', 'You can confirm receipt once Orion has dispatched the order');
  return o as { id: string; order_number: string; status: string; phone: string; name: string };
}

/** Sends a 6-digit delivery OTP to the dealer's registered mobile. */
export async function sendDeliveryOtp(orderId: string, dealerId: string) {
  const o = await dispatchedOrder(orderId, dealerId);
  const recent = await pool.query(`SELECT created_at FROM delivery_otps WHERE order_id = $1 AND created_at > NOW() - INTERVAL '30 seconds'`, [orderId]);
  if (recent.rows[0]) throw new HttpError(429, 'otp_rate_limited', 'Please wait 30 seconds before asking for another OTP');
  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await pool.query(
    `INSERT INTO delivery_otps (order_id, code_hash, expires_at) VALUES ($1, $2, NOW() + make_interval(mins => $3))
     ON CONFLICT (order_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, created_at = NOW()`,
    [orderId, hashOtp(orderId, otp), OTP_TTL_MIN],
  );
  const sent = await sendTextSms(o.phone, `Orion Paints: OTP ${otp} to confirm you received order ${o.order_number}. Valid ${OTP_TTL_MIN} minutes.`);
  return {
    sentTo: `******${o.phone.slice(-4)}`,
    smsSent: sent,
    expiresInSeconds: OTP_TTL_MIN * 60,
    ...(config.isProd && !config.demoMode ? {} : { devOtp: otp }),
  };
}

export async function confirmDelivery(
  orderId: string,
  dealer: { id: string; name: string },
  input: { method: 'otp' | 'signature'; otp?: string; signature?: string; receiverName: string; note?: string | null },
  ip: string | null,
) {
  await dispatchedOrder(orderId, dealer.id);
  if (input.method === 'otp') {
    if (!input.otp) throw new HttpError(400, 'validation_error', 'otp: Enter the OTP');
    const { rows } = await pool.query(
      `UPDATE delivery_otps SET attempts = attempts + 1 WHERE order_id = $1 AND expires_at > NOW() RETURNING code_hash, attempts`,
      [orderId],
    );
    if (!rows[0]) throw new HttpError(401, 'otp_invalid', 'OTP expired or not requested. Ask for a new one.');
    if (rows[0].attempts > MAX_ATTEMPTS) throw new HttpError(429, 'otp_locked', 'Too many wrong attempts. Ask for a new OTP.');
    if (!timingSafeEqual(Buffer.from(rows[0].code_hash), Buffer.from(hashOtp(orderId, input.otp)))) throw new HttpError(401, 'otp_invalid', 'Incorrect OTP');
  } else if (!input.signature || !SIGNATURE_RE.test(input.signature) || input.signature.length > SIGNATURE_MAX) {
    throw new HttpError(400, 'validation_error', 'signature: Sign in the box to confirm');
  }
  const actor: OrderActor = { type: 'dealer', id: dealer.id, name: dealer.name };
  await withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE factory_orders SET status = 'delivered', delivered_at = NOW(), delivery_confirmed_at = NOW(), delivery_confirmed_via = $2,
         delivery_confirmed_by_type = 'dealer', delivery_confirmed_by_id = $3, delivery_confirmed_by_name = $4, delivery_receiver_name = $5,
         delivery_signature = $6, delivery_note = $7, delivery_ip = $8
       WHERE id = $1 AND status = 'dispatched'`,
      [orderId, input.method, dealer.id, dealer.name, input.receiverName, input.method === 'signature' ? input.signature : null, input.note ?? null, ip],
    );
    if (!r.rowCount) throw new HttpError(409, 'not_dispatched', 'This order is no longer awaiting delivery');
    await c.query(`DELETE FROM delivery_otps WHERE order_id = $1`, [orderId]);
    await orderEvent(c, orderId, 'delivery_confirmed', actor, { via: input.method, receiverName: input.receiverName, note: input.note ?? null });
    await audit({ actorId: dealer.id, actorRole: 'dealer', action: 'order.delivery_confirmed', entityType: 'factory_order', entityId: orderId, ip,
      metadata: { via: input.method, receiverName: input.receiverName } }, c);
  });
}
