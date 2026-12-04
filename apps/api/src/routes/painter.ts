import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { readStored } from '../lib/storage.js';
import { applyKawach, familyMembersSchema, painterKawach } from '../services/kawach.js';
import { checkout, loadRewardOrder, REWARD_ORDER_SELECT } from '../services/lifeStore.js';

/** Painter mode of the unified mobile app (PRD §4.3). Every route is scoped to the signed-in painter. */
export const painterRouter = Router();

const TZ = config.timezone;
const MONTH_START = `(date_trunc('month', NOW() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;
const phone = z.string().trim().transform((s) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((s) => /^[6-9]\d{9}$/.test(s), 'Enter a valid 10-digit mobile number');

async function monthStats(painterId: string) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS scans, COALESCE(SUM(s.cash_paid), 0) AS cash, COALESCE(SUM(s.points_earned), 0)::int AS points,
            COALESCE(SUM(CASE WHEN p.unit = 'L' THEN p.pack_volume_litres ELSE 0 END), 0) AS litres
     FROM qr_scans s JOIN qr_codes qc ON qc.id = s.qr_code_id JOIN products p ON p.id = qc.product_id
     WHERE s.painter_id = $1 AND s.status = 'valid' AND s.scanned_at >= ${MONTH_START}`,
    [painterId],
  );
  return rows[0] as { scans: number; cash: number; points: number; litres: number };
}

painterRouter.get('/me', async (req, res) => {
  const id = req.painter!.id;
  const [p, stats, kawach, recent] = await Promise.all([
    pool.query(
      `SELECT p.id, p.name, p.phone, p.avatar_url AS "avatarUrl", p.kyc_status AS "kycStatus", p.status, p.region, p.city,
              p.reward_points AS "rewardPoints", p.lifetime_cash_earned AS "lifetimeCashEarned",
              p.preferred_language AS "preferredLanguage", p.address, p.pincode,
              p.nominee_name AS "nomineeName", p.nominee_relation AS "nomineeRelation", p.nominee_phone AS "nomineePhone",
              json_build_object('id', d.id, 'name', d.name, 'code', d.code, 'city', d.city, 'phone', d.phone, 'contactPerson', d.contact_person) AS dealer
       FROM painters p LEFT JOIN dealers d ON d.id = p.mapped_dealer_id WHERE p.id = $1`,
      [id],
    ),
    monthStats(id),
    painterKawach(id),
    pool.query(
      `SELECT id, type, points_delta AS "pointsDelta", balance_after AS "balanceAfter", description, created_at AS "createdAt"
       FROM wallet_transactions WHERE painter_id = $1 ORDER BY created_at DESC LIMIT 5`,
      [id],
    ),
  ]);
  const litres = Number(stats.litres);
  const next = config.painterMilestonesLitres.find((m) => m > litres) ?? null;
  const prev = [...config.painterMilestonesLitres].reverse().find((m) => m <= litres) ?? 0;
  res.json({
    painter: p.rows[0],
    month: {
      scans: stats.scans,
      cashEarned: Number(stats.cash),
      pointsEarned: stats.points,
      litres,
      milestone: { previous: prev, next, progress: next ? Math.min(1, (litres - prev) / (next - prev)) : 1 },
    },
    kawach: { state: kawach.state, daysLeft: kawach.daysLeft, expiryDate: kawach.policy?.expiryDate ?? null },
    recentTransactions: recent.rows,
  });
});

painterRouter.patch('/me', async (req, res) => {
  const body = z.object({ preferredLanguage: z.enum(['en', 'hi']) }).parse(req.body);
  await pool.query(`UPDATE painters SET preferred_language = $2 WHERE id = $1`, [req.painter!.id, body.preferredLanguage]);
  res.json({ ok: true, preferredLanguage: body.preferredLanguage });
});

/** Reward Points Wallet: the balance broken down by source, and the statement. */
painterRouter.get('/wallet', async (req, res) => {
  const q = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
    type: z.enum(['all', 'earned', 'store', 'kawach']).default('all'),
  }).parse(req.query);
  const id = req.painter!.id;
  const filter = {
    all: '',
    earned: `AND w.type IN ('qr_scan', 'admin_bonus', 'admin_adjustment')`,
    store: `AND w.type IN ('life_store_redeem', 'life_store_refund')`,
    kawach: `AND w.type IN ('kawach_renewal', 'kawach_refund')`,
  }[q.type];
  const [summary, list, total] = await Promise.all([
    pool.query(
      `SELECT p.reward_points AS balance,
         COALESCE(SUM(w.points_delta) FILTER (WHERE w.type = 'qr_scan'), 0)::int AS "earnedScans",
         COALESCE(SUM(w.points_delta) FILTER (WHERE w.type IN ('admin_bonus', 'admin_adjustment')), 0)::int AS bonuses,
         COALESCE(-SUM(w.points_delta) FILTER (WHERE w.type IN ('life_store_redeem', 'life_store_refund')), 0)::int AS "redeemedStore",
         COALESCE(-SUM(w.points_delta) FILTER (WHERE w.type IN ('kawach_renewal', 'kawach_refund')), 0)::int AS "kawachDeductions"
       FROM painters p LEFT JOIN wallet_transactions w ON w.painter_id = p.id WHERE p.id = $1 GROUP BY p.reward_points`,
      [id],
    ),
    pool.query(
      `SELECT w.id, w.type, w.points_delta AS "pointsDelta", w.balance_after AS "balanceAfter", w.description, w.created_at AS "createdAt",
              w.reference_id AS "referenceId"
       FROM wallet_transactions w WHERE w.painter_id = $1 ${filter}
       ORDER BY w.created_at DESC, w.id LIMIT $2 OFFSET $3`,
      [id, q.pageSize, (q.page - 1) * q.pageSize],
    ),
    pool.query(`SELECT COUNT(*)::int AS n FROM wallet_transactions w WHERE w.painter_id = $1 ${filter}`, [id]),
  ]);
  res.json({ summary: summary.rows[0], transactions: list.rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize });
});

/** Transaction Timeline: every scan (with product, batch, dealer and cash), Life Store order and Kawach entry. */
painterRouter.get('/timeline', async (req, res) => {
  const q = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
  }).parse(req.query);
  const { rows } = await pool.query(
    `SELECT w.id, w.type, w.points_delta AS "pointsDelta", w.balance_after AS "balanceAfter", w.description, w.created_at AS "createdAt",
            CASE WHEN s.id IS NOT NULL THEN json_build_object(
              'serial', s.qr_serial, 'cashPaid', s.cash_paid, 'product', pr.name, 'packSize', pr.pack_size,
              'batchNumber', qb.batch_number, 'dealerName', d.name, 'dealerCity', d.city) END AS scan,
            CASE WHEN ro.id IS NOT NULL THEN json_build_object('id', ro.id, 'orderNumber', ro.order_number, 'status', ro.status) END AS "storeOrder",
            CASE WHEN k.id IS NOT NULL THEN json_build_object('id', k.id, 'status', k.status) END AS kawach
     FROM wallet_transactions w
     LEFT JOIN qr_scans s ON w.type = 'qr_scan' AND s.id = w.reference_id
     LEFT JOIN qr_codes qc ON qc.id = s.qr_code_id
     LEFT JOIN qr_batches qb ON qb.id = qc.batch_id
     LEFT JOIN products pr ON pr.id = qc.product_id
     LEFT JOIN dealers d ON d.id = s.dealer_id
     LEFT JOIN reward_orders ro ON w.type IN ('life_store_redeem', 'life_store_refund') AND ro.id = w.reference_id
     LEFT JOIN kawach_policies k ON w.type IN ('kawach_renewal', 'kawach_refund') AND k.id = w.reference_id
     WHERE w.painter_id = $1
     ORDER BY w.created_at DESC, w.id LIMIT $2 OFFSET $3`,
    [req.painter!.id, q.pageSize, (q.page - 1) * q.pageSize],
  );
  res.json({ items: rows, page: q.page, pageSize: q.pageSize, hasMore: rows.length === q.pageSize });
});

// ── Orion Life Store ──────────────────────────────────────────────────────────

painterRouter.post('/life-store/checkout', async (req, res) => {
  const body = z.object({
    items: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(config.lifeStore.maxItemsPerOrder) }))
      .min(1).max(config.lifeStore.maxItemsPerOrder),
    recipientName: z.string().trim().min(2).max(120),
    recipientPhone: phone,
    shippingAddress: z.string().trim().min(10).max(500),
    pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code'),
  }).parse(req.body);
  const order = await checkout(req.painter!.id, body);
  await audit({ actorId: req.painter!.id, actorRole: 'painter', action: 'life_store.checkout', entityType: 'reward_order', entityId: order.id,
    ip: req.ip ?? null, metadata: { orderNumber: order.orderNumber, totalPoints: order.totalPoints } });
  res.status(201).json({ order });
});

painterRouter.get('/life-store/orders', async (req, res) => {
  const { rows } = await pool.query(`${REWARD_ORDER_SELECT} WHERE o.painter_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [req.painter!.id]);
  res.json({ orders: rows });
});

painterRouter.get('/life-store/orders/:id', async (req, res) => {
  const order = await loadRewardOrder(z.string().uuid().parse(req.params.id));
  if (order.painterId !== req.painter!.id) throw new HttpError(404, 'not_found', 'Order not found');
  res.json({ order });
});

// ── Orion Suraksha Kawach ─────────────────────────────────────────────────────

painterRouter.get('/kawach', async (req, res) => {
  res.json(await painterKawach(req.painter!.id));
});

painterRouter.post('/kawach/apply', async (req, res) => {
  const body = z.object({
    nominee: z.object({
      name: z.string().trim().min(2).max(120),
      relation: z.string().trim().min(2).max(60),
      phone,
    }),
    /** GHI family floater (spouse, children). Omitted on a renewal = keep the previous policy's members. */
    members: familyMembersSchema.optional(),
  }).parse(req.body);
  const policy = await applyKawach(req.painter!.id, body.nominee, body.members);
  await audit({ actorId: req.painter!.id, actorRole: 'painter', action: 'kawach.apply', entityType: 'kawach_policy', entityId: policy.id,
    ip: req.ip ?? null, metadata: { points: policy.annualPointsCost, members: policy.members.length } });
  res.status(201).json({ policy, kawach: await painterKawach(req.painter!.id) });
});

painterRouter.patch('/kawach/auto-renew', async (req, res) => {
  const { autoRenew } = z.object({ autoRenew: z.boolean() }).parse(req.body);
  const r = await pool.query(
    `UPDATE kawach_policies SET auto_renew = $2, updated_at = NOW()
     WHERE id = (SELECT id FROM kawach_policies WHERE painter_id = $1 AND status = 'active' ORDER BY expiry_date DESC LIMIT 1)`,
    [req.painter!.id, autoRenew],
  );
  if (!r.rowCount) throw new HttpError(404, 'no_active_policy', 'You do not have an active Kawach policy');
  res.json({ autoRenew });
});

/** Policy PDF download: only the painter's own policy, never a public URL (PRD §8.4). */
painterRouter.get('/kawach/:id/document', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(
    `SELECT policy_document_path, policy_number FROM kawach_policies WHERE id = $1 AND painter_id = $2 AND status IN ('active', 'expired')`,
    [id, req.painter!.id],
  );
  if (!rows[0]?.policy_document_path) throw new HttpError(404, 'not_found', 'Policy document not available');
  const data = await readStored(rows[0].policy_document_path);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Orion-Suraksha-Kawach-${String(rows[0].policy_number).replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
});
