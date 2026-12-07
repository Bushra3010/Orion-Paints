import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { looksLikeToken, verifyToken } from '../lib/qrToken.js';
import type { DealerAccount } from '../middleware/auth.js';
import { runningSchemesForScan } from './schemes.js';

export type RejectionCode =
  | 'invalid_qr'
  | 'already_redeemed'
  | 'qr_blocked'
  | 'batch_blocked'
  | 'batch_paused'
  | 'batch_expired'
  | 'region_mismatch'
  | 'painter_not_found'
  | 'painter_not_mapped'
  | 'painter_on_hold'
  | 'kyc_rejected'
  | 'dealer_on_hold';

const REJECTIONS: Record<RejectionCode, { http: number; message: string; fraud?: { type: string; severity: number } }> = {
  invalid_qr: { http: 404, message: 'Invalid QR. This code is not a genuine Orion Paints coupon.' },
  already_redeemed: { http: 409, message: 'This coupon has already been redeemed.', fraud: { type: 'duplicate_attempt', severity: 95 } },
  qr_blocked: { http: 422, message: 'This coupon has been blocked by Orion HQ.' },
  batch_blocked: { http: 422, message: 'This batch is blocked for a quality hold. Coupon cannot be redeemed.', fraud: { type: 'blocked_batch', severity: 85 } },
  batch_paused: { http: 422, message: 'This batch is temporarily paused by Orion HQ.' },
  batch_expired: { http: 422, message: 'This coupon has expired.' },
  region_mismatch: { http: 422, message: 'This coupon is not valid in your territory.' },
  painter_not_found: { http: 404, message: 'Painter not found.' },
  painter_not_mapped: { http: 403, message: 'This painter is not mapped to your dealership.' },
  painter_on_hold: { http: 422, message: 'This painter account is on hold.' },
  kyc_rejected: { http: 422, message: "This painter's KYC was rejected." },
  dealer_on_hold: { http: 403, message: 'Your dealer account is on hold. Redemptions are blocked.', fraud: { type: 'unauthorized_dealer', severity: 90 } },
};

export class Rejection extends Error {
  constructor(
    public code: RejectionCode,
    public details: Record<string, unknown> = {},
    public ctx: { qrCodeId?: string; serial?: string; painterId?: string } = {},
  ) {
    super(REJECTIONS[code].message);
  }
  toHttpError() {
    return new HttpError(REJECTIONS[this.code].http, this.code, this.message, this.details);
  }
}

export interface ScanInput {
  tokenOrSerial: string;
  painterId: string;
  lat?: number;
  lng?: number;
  deviceId?: string;
  /**
   * The dealer's answer to "Add this product's volume to the running scheme?" (redeem only; default YES). NO keeps
   * the scan out of the painter's schemes; cash and points are unaffected.
   */
  addToSchemes?: boolean;
}

interface Evaluated {
  qr: { id: string; batchId: string; serial: string; cash: number; points: number; batchNumber: string; productId: string };
  product: { name: string; sku: string; packSize: string };
  painter: { id: string; name: string; phone: string };
  month: string;
  /** Business day (IST) of the scan, YYYY-MM-DD: the daily Party CN it rolls into. */
  day: string;
}

/**
 * Every rule that decides whether a coupon can be redeemed. Used by the dry-run (`lock: false`)
 * and by the real redemption, where `lock: true` takes a row lock on the QR for the rest of the
 * transaction so two simultaneous scans of one coupon are serialised.
 */
async function evaluate(q: Queryable, dealerId: string, input: ScanInput, lock: boolean): Promise<Evaluated> {
  const key = input.tokenOrSerial.trim();

  // Dealer status is re-read here (not taken from the JWT/session) so an HQ hold applies instantly.
  const d = await q.query(
    `SELECT status, region, to_char(NOW() AT TIME ZONE $2, 'YYYY-MM') AS month, to_char(NOW() AT TIME ZONE $2, 'YYYY-MM-DD') AS day
     FROM dealers WHERE id = $1`,
    [dealerId, config.timezone],
  );
  const dealer = d.rows[0];
  if (!dealer || dealer.status !== 'active') throw new Rejection('dealer_on_hold', {}, { serial: key, painterId: input.painterId });

  // A sticker payload with a bad signature is a forgery: reject before touching the QR table.
  if (looksLikeToken(key) && !verifyToken(key)) throw new Rejection('invalid_qr', {}, { serial: key, painterId: input.painterId });

  const r = await q.query(
    `SELECT qc.id, qc.batch_id, qc.product_id, qc.serial_number, qc.cash_value, qc.points, qc.status, qc.redeemed_at,
            qb.status AS batch_status, qb.region AS batch_region, qb.batch_number,
            (qb.exp_date < (NOW() AT TIME ZONE $2)::date) AS expired,
            p.name AS product_name, p.sku, p.pack_size,
            rp.name AS redeemed_painter_name
     FROM qr_codes qc
     JOIN qr_batches qb ON qb.id = qc.batch_id
     JOIN products p ON p.id = qc.product_id
     LEFT JOIN painters rp ON rp.id = qc.redeemed_by_painter_id
     WHERE qc.encrypted_token = $1 OR qc.serial_number = $1
     ${lock ? 'FOR UPDATE OF qc' : ''}`,
    [key, config.timezone],
  );
  const qr = r.rows[0];
  if (!qr) throw new Rejection('invalid_qr', {}, { serial: key, painterId: input.painterId });
  const ctx = { qrCodeId: qr.id as string, serial: qr.serial_number as string, painterId: input.painterId };

  if (qr.status === 'redeemed') {
    throw new Rejection('already_redeemed', { redeemedAt: qr.redeemed_at, redeemedByPainter: qr.redeemed_painter_name }, ctx);
  }
  if (qr.status === 'blocked') throw new Rejection('qr_blocked', {}, ctx);
  if (qr.batch_status === 'blocked') throw new Rejection('batch_blocked', { batchNumber: qr.batch_number }, ctx);
  if (qr.batch_status === 'paused') throw new Rejection('batch_paused', { batchNumber: qr.batch_number }, ctx);
  if (qr.expired) throw new Rejection('batch_expired', { batchNumber: qr.batch_number }, ctx);
  if (qr.batch_region.toLowerCase() !== 'all india' && qr.batch_region.toLowerCase() !== String(dealer.region).toLowerCase()) {
    throw new Rejection('region_mismatch', { batchRegion: qr.batch_region }, ctx);
  }

  const p = await q.query(`SELECT id, name, phone, status, kyc_status, mapped_dealer_id FROM painters WHERE id = $1`, [input.painterId]);
  const painter = p.rows[0];
  if (!painter || painter.status === 'archived') throw new Rejection('painter_not_found', {}, { ...ctx, painterId: undefined });
  if (painter.mapped_dealer_id !== dealerId) throw new Rejection('painter_not_mapped', {}, ctx);
  if (painter.status !== 'active') throw new Rejection('painter_on_hold', {}, ctx);
  if (painter.kyc_status === 'rejected') throw new Rejection('kyc_rejected', {}, ctx);

  return {
    qr: { id: qr.id, batchId: qr.batch_id, serial: qr.serial_number, cash: qr.cash_value, points: qr.points, batchNumber: qr.batch_number,
      productId: qr.product_id },
    product: { name: qr.product_name, sku: qr.sku, packSize: qr.pack_size },
    painter: { id: painter.id, name: painter.name, phone: painter.phone },
    month: dealer.month,
    day: dealer.day,
  };
}

/**
 * Dry run for the verification card. A valid coupon writes nothing. A coupon that is itself evidence of fraud
 * (already redeemed, blocked batch, dealer on hold) is logged and alerted here, because the app checks before it
 * redeems and such a coupon never reaches the redemption step.
 */
export async function validateScan(dealer: DealerAccount, input: ScanInput) {
  try {
    const e = await evaluate(pool, dealer.id, input, false);
    // Schemes this scan would count toward; when any, the app asks the dealer whether to add it (default YES).
    const runningSchemes = await runningSchemesForScan(pool, { painterId: e.painter.id, dealerId: dealer.id, productId: e.qr.productId });
    return {
      valid: true as const,
      serial: e.qr.serial,
      batchNumber: e.qr.batchNumber,
      product: e.product,
      cashToPay: e.qr.cash,
      pointsToCredit: e.qr.points,
      painter: e.painter,
      runningSchemes,
    };
  } catch (err) {
    if (err instanceof Rejection) {
      if (REJECTIONS[err.code].fraud) await recordRejection(dealer, input, err);
      return { valid: false as const, code: err.code, message: err.message, details: err.details };
    }
    throw err;
  }
}

/** One Party CN per dealer per day, e.g. CN-20261205-DLR-JPR-001. */
const cnNumber = (day: string, dealerCode: string) => `CN-${day.replace(/-/g, '')}-${dealerCode}`;

const CN_UPSERT = `
  INSERT INTO dealer_credit_notes (cn_number, dealer_id, cn_date, reconciliation_month, total_scans, valid_scans, rejected_scans, total_coupon_cash_value)
  VALUES ($1, $2, $3::date, to_char($3::date, 'YYYY-MM'), 1, $4, $5, $6)
  ON CONFLICT (dealer_id, cn_date) DO UPDATE SET
    total_scans = dealer_credit_notes.total_scans + 1,
    valid_scans = dealer_credit_notes.valid_scans + EXCLUDED.valid_scans,
    rejected_scans = dealer_credit_notes.rejected_scans + EXCLUDED.rejected_scans,
    total_coupon_cash_value = dealer_credit_notes.total_coupon_cash_value + EXCLUDED.total_coupon_cash_value`;

/**
 * The redemption transaction has rolled back by the time this runs, so the rejected scan and any
 * fraud alert are written in their own transaction — otherwise the rollback would erase the evidence.
 */
async function recordRejection(dealer: DealerAccount, input: ScanInput, rej: Rejection): Promise<void> {
  await withTransaction(async (c) => {
    const m = await c.query(`SELECT to_char(NOW() AT TIME ZONE $1, 'YYYY-MM-DD') AS day`, [config.timezone]);
    await c.query(
      `INSERT INTO qr_scans (qr_code_id, qr_serial, painter_id, dealer_id, status, rejection_reason, device_fingerprint, latitude, longitude)
       VALUES ($1, $2, (SELECT id FROM painters WHERE id = $3), $4, 'rejected', $5, $6, $7, $8)`,
      [rej.ctx.qrCodeId ?? null, (rej.ctx.serial ?? input.tokenOrSerial).slice(0, 80), rej.ctx.painterId ?? null, dealer.id,
       rej.code, input.deviceId ?? null, input.lat ?? null, input.lng ?? null],
    );
    await c.query(CN_UPSERT, [cnNumber(m.rows[0].day, dealer.code), dealer.id, m.rows[0].day, 0, 1, 0]);
    const fraud = REJECTIONS[rej.code].fraud;
    if (fraud) {
      await c.query(
        `INSERT INTO fraud_alerts (type, severity_num, target_entity, dealer_id, painter_id, details)
         VALUES ($1, $2, $3, $4, (SELECT id FROM painters WHERE id = $5), $6)`,
        [fraud.type, fraud.severity, (rej.ctx.serial ?? dealer.code).slice(0, 120), dealer.id, rej.ctx.painterId ?? null,
         `${rej.message} Dealer ${dealer.code} (${dealer.name}).${describeDetails(rej.details)}`],
      );
    }
  });
}

/** Human-readable evidence for the alert text (shown to HQ in the Fraud & Risk Center). */
function describeDetails(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (d.redeemedAt) {
    const when = new Date(String(d.redeemedAt)).toLocaleString('en-IN', { timeZone: config.timezone, dateStyle: 'medium', timeStyle: 'short' });
    parts.push(`Originally redeemed ${when} IST${d.redeemedByPainter ? ` for ${d.redeemedByPainter}` : ''}.`);
  }
  if (d.batchNumber) parts.push(`Batch ${d.batchNumber}.`);
  if (d.batchRegion) parts.push(`Batch territory ${d.batchRegion}.`);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/** Post-settlement anomaly checks. These raise alerts for HQ review; they do not undo a valid scan. */
async function runFraudChecks(dealer: DealerAccount, input: ScanInput, serial: string, painterId: string): Promise<void> {
  if (input.deviceId) {
    const v = await pool.query(
      `SELECT COUNT(*)::int AS n FROM qr_scans WHERE device_fingerprint = $1 AND scanned_at > NOW() - make_interval(mins => $2)`,
      [input.deviceId, config.redeem.velocityWindowMin],
    );
    if (v.rows[0].n > config.redeem.velocityThreshold) {
      // One open alert per dealer per window, not one per scan.
      await pool.query(
        `INSERT INTO fraud_alerts (type, severity_num, target_entity, dealer_id, details)
         SELECT 'velocity_spike', 80, $1, $2, $3
         WHERE NOT EXISTS (SELECT 1 FROM fraud_alerts WHERE type = 'velocity_spike' AND dealer_id = $2
                           AND status = 'investigating' AND created_at > NOW() - make_interval(mins => $4))`,
        [dealer.code, dealer.id, `${v.rows[0].n} scans in ${config.redeem.velocityWindowMin} minutes from device ${input.deviceId}.`,
         config.redeem.velocityWindowMin],
      );
    }
  }
  if (input.lat !== undefined && input.lng !== undefined && dealer.latitude !== null && dealer.longitude !== null) {
    const km = distanceKm(input.lat, input.lng, dealer.latitude, dealer.longitude);
    if (km > config.redeem.geoLimitKm) {
      await pool.query(
        `INSERT INTO fraud_alerts (type, severity_num, target_entity, dealer_id, painter_id, details)
         VALUES ('geo_mismatch', 75, $1, $2, $3, $4)`,
        [serial, dealer.id, painterId, `Scan location is ${Math.round(km)} km from ${dealer.name}'s registered shop in ${dealer.city}.`],
      );
    }
  }
}

export async function redeemScan(dealer: DealerAccount, input: ScanInput, ip: string | null) {
  // PRD §8.2: max 30 scans per minute per dealer device (counted in the DB so it holds across PM2 workers).
  if (input.deviceId) {
    const n = await pool.query(
      `SELECT COUNT(*)::int AS n FROM qr_scans
       WHERE dealer_id = $1 AND device_fingerprint = $2 AND scanned_at > NOW() - INTERVAL '1 minute'`,
      [dealer.id, input.deviceId],
    );
    if (n.rows[0].n >= config.redeem.maxPerMinutePerDevice) {
      throw new HttpError(429, 'rate_limited', 'Too many scans from this device. Please wait a minute.');
    }
  }

  let receipt;
  try {
    receipt = await withTransaction(async (c) => {
      // 1 + 2. Lock the QR row, then validate everything inside the transaction.
      const e = await evaluate(c, dealer.id, input, true);

      // 3. Mark the QR permanently redeemed. The status guard is a second line of defence behind the row lock.
      const upd = await c.query(
        `UPDATE qr_codes SET status = 'redeemed', redeemed_at = NOW(), redeemed_by_painter_id = $2, redeemed_by_dealer_id = $3
         WHERE id = $1 AND status = 'active'`,
        [e.qr.id, e.painter.id, dealer.id],
      );
      if (upd.rowCount !== 1) throw new Rejection('already_redeemed', {}, { qrCodeId: e.qr.id, serial: e.qr.serial, painterId: e.painter.id });
      await c.query(`UPDATE qr_batches SET redeemed_count = redeemed_count + 1 WHERE id = $1`, [e.qr.batchId]);

      // NO only matters when there was a running scheme to ask about; otherwise the scan keeps counting as before
      // (e.g. toward a scheme the painter joins later in its window).
      const running = await runningSchemesForScan(c, { painterId: e.painter.id, dealerId: dealer.id, productId: e.qr.productId });
      const countInSchemes = input.addToSchemes !== false || running.length === 0;

      // 5a. Scan log (inserted before the wallet entry so the ledger can reference it).
      const scan = await c.query(
        `INSERT INTO qr_scans (qr_code_id, qr_serial, painter_id, dealer_id, cash_paid, points_earned, status, device_fingerprint, latitude, longitude,
                               count_in_schemes)
         VALUES ($1,$2,$3,$4,$5,$6,'valid',$7,$8,$9,$10) RETURNING id, scanned_at`,
        [e.qr.id, e.qr.serial, e.painter.id, dealer.id, e.qr.cash, e.qr.points, input.deviceId ?? null, input.lat ?? null, input.lng ?? null,
         countInSchemes],
      );

      // 4. Credit reward points (the only redeemable balance) and the informational cash summary.
      const bal = await c.query(
        `UPDATE painters SET reward_points = reward_points + $2, lifetime_cash_earned = lifetime_cash_earned + $3
         WHERE id = $1 RETURNING reward_points`,
        [e.painter.id, e.qr.points, e.qr.cash],
      );
      await c.query(
        `INSERT INTO wallet_transactions (painter_id, type, points_delta, balance_after, reference_id, description)
         VALUES ($1, 'qr_scan', $2, $3, $4, $5)`,
        [e.painter.id, e.qr.points, bal.rows[0].reward_points, scan.rows[0].id,
         `${e.product.name} ${e.product.packSize} · ${e.qr.serial} · at ${dealer.name}`],
      );

      // 5b. Roll the scan into this dealer's Party Credit Note for the day.
      const cn = cnNumber(e.day, dealer.code);
      await c.query(CN_UPSERT, [cn, dealer.id, e.day, 1, 0, e.qr.cash]);

      await audit(
        { actorId: dealer.id, actorRole: 'dealer', action: 'qr.redeem', entityType: 'qr_code', entityId: e.qr.id, ip,
          metadata: { serial: e.qr.serial, painterId: e.painter.id, cash: e.qr.cash, points: e.qr.points, scanId: scan.rows[0].id,
            ...(running.length ? { schemes: running.map((x) => x.id), addedToSchemes: countInSchemes } : {}) } },
        c,
      );

      return {
        receiptNumber: scan.rows[0].id as string,
        scannedAt: scan.rows[0].scanned_at as Date,
        serial: e.qr.serial,
        batchNumber: e.qr.batchNumber,
        product: e.product,
        cashPaid: e.qr.cash,
        pointsCredited: e.qr.points,
        painter: { ...e.painter, rewardPointsBalance: bal.rows[0].reward_points as number },
        dealer: { id: dealer.id, code: dealer.code, name: dealer.name, city: dealer.city },
        creditNoteNumber: cn,
        creditNoteMonth: e.month,
        creditNoteDate: e.day,
        /** Running schemes this scan counts toward (empty when the dealer answered NO or none applied). */
        schemes: countInSchemes ? running : [],
      };
    });
  } catch (err) {
    if (err instanceof Rejection) {
      await recordRejection(dealer, input, err);
      throw err.toHttpError();
    }
    throw err;
  }

  // Never let an alerting failure turn a settled redemption into an error for the counter.
  await runFraudChecks(dealer, input, receipt.serial, receipt.painter.id).catch((e) => console.error('fraud check failed', e));
  return receipt;
}
