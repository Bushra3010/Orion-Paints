import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { regionScope, requirePermission, salesmanDealerSql, salesmanScope } from '../middleware/auth.js';
import { REGIONS } from './adminDealers.js';

/** Module 10: Market Intelligence & Analytics. Volumes are litres (L packs) and kilograms (Kg packs), never mixed. */
export const adminAnalyticsRouter = Router();

const TZ = config.timezone;

adminAnalyticsRouter.get('/', requirePermission('analytics', 'view'), async (req, res) => {
  const q = z.object({ months: z.coerce.number().int().refine((m) => [3, 6, 12].includes(m)).default(6), region: z.enum(REGIONS).optional() }).parse(req.query);
  // Region-restricted staff always see their own region; others may filter.
  const region = regionScope(req.admin) ?? q.region ?? null;
  const start = `(date_trunc('month', NOW() AT TIME ZONE '${TZ}') - make_interval(months => $1::int - 1)) AT TIME ZONE '${TZ}'`;
  // Salesmen ($3) only count their own dealers.
  const dRegion = `($2::text IS NULL OR d.region = $2::text) AND ${salesmanDealerSql('d.id', '$3')}`;
  const p = [q.months, region, salesmanScope(req.admin)];

  const ORDERED = `
    SELECT o.dealer_id, o.created_at, i.product_id, i.quantity, i.quantity * i.unit_price AS value
    FROM factory_orders o JOIN factory_order_items i ON i.order_id = o.id
    WHERE o.status IN ('dispatched', 'delivered') AND o.created_at >= ${start}`;
  const SCANNED = `
    SELECT s.dealer_id, s.painter_id, s.scanned_at, qc.product_id, qc.batch_id, s.cash_paid, s.points_earned
    FROM qr_scans s JOIN qr_codes qc ON qc.id = s.qr_code_id
    WHERE s.status = 'valid' AND s.scanned_at >= ${start}`;
  const vol = (alias: string, qty: string) =>
    `COALESCE(SUM(CASE WHEN ${alias}.unit IN ('L', 'ML') THEN ${alias}.pack_volume_litres * ${qty} END), 0) AS litres,
     COALESCE(SUM(CASE WHEN ${alias}.unit IN ('Kg', 'GM') THEN ${alias}.pack_volume_litres * ${qty} END), 0) AS kg`;

  const [territory, trend, skus, gaps, topPainters, topDealers, batches, campaigns, totals] = await Promise.all([
    // Territory / state / city consumption from dispatched factory orders, with painter offtake (scans) alongside.
    pool.query(
      `WITH ord AS (SELECT d.region, d.state, d.city, ${vol('pr', 'x.quantity')}, SUM(x.value) AS turnover
                    FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id
                    WHERE ${dRegion} GROUP BY 1, 2, 3),
            sc AS (SELECT d.region, d.state, d.city, ${vol('pr', '1')}, COUNT(*) AS scans
                   FROM (${SCANNED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id
                   WHERE ${dRegion} GROUP BY 1, 2, 3)
       SELECT COALESCE(ord.region, sc.region) AS region, COALESCE(ord.state, sc.state) AS state, COALESCE(ord.city, sc.city) AS city,
              COALESCE(ord.litres, 0) AS "orderedLitres", COALESCE(ord.kg, 0) AS "orderedKg", COALESCE(ord.turnover, 0) AS turnover,
              COALESCE(sc.litres, 0) AS "scannedLitres", COALESCE(sc.scans, 0)::int AS scans
       FROM ord FULL JOIN sc ON sc.region = ord.region AND sc.state = ord.state AND sc.city = ord.city
       ORDER BY "orderedLitres" DESC, "scannedLitres" DESC`,
      p,
    ),
    // Month-by-month volume ordered vs scanned.
    pool.query(
      `WITH m AS (SELECT to_char(generate_series(date_trunc('month', NOW() AT TIME ZONE '${TZ}') - make_interval(months => $1::int - 1),
                                                   date_trunc('month', NOW() AT TIME ZONE '${TZ}'), INTERVAL '1 month'), 'YYYY-MM') AS month),
            ord AS (SELECT to_char(x.created_at AT TIME ZONE '${TZ}', 'YYYY-MM') AS month, ${vol('pr', 'x.quantity')}
                    FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id WHERE ${dRegion} GROUP BY 1),
            sc AS (SELECT to_char(x.scanned_at AT TIME ZONE '${TZ}', 'YYYY-MM') AS month, ${vol('pr', '1')}, COUNT(*) AS scans
                   FROM (${SCANNED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id WHERE ${dRegion} GROUP BY 1)
       SELECT m.month, COALESCE(ord.litres, 0) AS "orderedLitres", COALESCE(ord.kg, 0) AS "orderedKg",
              COALESCE(sc.litres, 0) AS "scannedLitres", COALESCE(sc.scans, 0)::int AS scans
       FROM m LEFT JOIN ord ON ord.month = m.month LEFT JOIN sc ON sc.month = m.month ORDER BY m.month`,
      p,
    ),
    // SKU adoption: how many active dealers stock it, volume, and scan velocity (scans per month in the window).
    pool.query(
      `WITH active AS (SELECT COUNT(*)::int AS n FROM dealers d WHERE d.status = 'active' AND ${dRegion}),
            ord AS (SELECT x.product_id, COUNT(DISTINCT x.dealer_id)::int AS dealers, SUM(x.quantity) AS units
                    FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id WHERE ${dRegion} GROUP BY 1),
            sc AS (SELECT x.product_id, COUNT(*)::int AS scans, COUNT(DISTINCT x.painter_id)::int AS painters
                   FROM (${SCANNED}) x JOIN dealers d ON d.id = x.dealer_id WHERE ${dRegion} GROUP BY 1)
       SELECT pr.id, pr.sku, pr.name, pr.category, pr.pack_size AS "packSize", pr.unit,
              COALESCE(ord.dealers, 0) AS "dealersOrdering", active.n AS "activeDealers",
              CASE WHEN active.n > 0 THEN ROUND(100.0 * COALESCE(ord.dealers, 0) / active.n) ELSE 0 END::int AS "adoptionPct",
              COALESCE(ord.units, 0)::int AS "unitsOrdered", COALESCE(ord.units, 0) * pr.pack_volume_litres AS volume,
              COALESCE(sc.scans, 0) AS scans, COALESCE(sc.painters, 0) AS painters,
              ROUND(COALESCE(sc.scans, 0)::numeric / $1::int, 1) AS "scansPerMonth"
       FROM products pr CROSS JOIN active LEFT JOIN ord ON ord.product_id = pr.id LEFT JOIN sc ON sc.product_id = pr.id
       WHERE pr.active ORDER BY "adoptionPct" DESC, volume DESC`,
      p,
    ),
    // Category gaps: active dealers who have not ordered anything in a category during the window.
    pool.query(
      `SELECT c.category, COUNT(d.id)::int AS "dealersMissing",
              COALESCE(json_agg(json_build_object('id', d.id, 'name', d.name, 'code', d.code, 'city', d.city) ORDER BY d.name)
                FILTER (WHERE d.id IS NOT NULL), '[]') AS dealers
       FROM (SELECT DISTINCT category FROM products WHERE active) c
       LEFT JOIN dealers d ON d.status = 'active' AND ${dRegion} AND NOT EXISTS (
         SELECT 1 FROM (${ORDERED}) x JOIN products pr ON pr.id = x.product_id WHERE x.dealer_id = d.id AND pr.category = c.category)
       GROUP BY c.category ORDER BY "dealersMissing" DESC`,
      p,
    ),
    pool.query(
      `SELECT pt.id, pt.name, pt.phone, pt.city, d.name AS "dealerName", ${vol('pr', '1')}, COUNT(*)::int AS scans, SUM(x.points_earned)::int AS points
       FROM (${SCANNED}) x JOIN painters pt ON pt.id = x.painter_id JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id
       WHERE ${dRegion} GROUP BY pt.id, d.name ORDER BY litres DESC, scans DESC LIMIT 10`,
      p,
    ),
    pool.query(
      `SELECT d.id, d.name, d.code, d.city, d.region, SUM(x.value) AS turnover, ${vol('pr', 'x.quantity')}
       FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id
       WHERE ${dRegion} GROUP BY d.id ORDER BY turnover DESC LIMIT 10`,
      p,
    ),
    // Batch consumption speed: share redeemed and redemptions per day since manufacture.
    pool.query(
      `SELECT b.id, b.batch_number AS "batchNumber", b.campaign, b.region, b.status, pr.sku, b.total_qr_count AS total, b.redeemed_count AS redeemed,
              ROUND(100.0 * b.redeemed_count / b.total_qr_count, 1) AS "redeemedPct",
              GREATEST(1, (NOW() AT TIME ZONE '${TZ}')::date - b.mfg_date) AS "daysLive",
              ROUND(b.redeemed_count::numeric / GREATEST(1, (NOW() AT TIME ZONE '${TZ}')::date - b.mfg_date), 2) AS "perDay"
       FROM qr_batches b JOIN products pr ON pr.id = b.product_id
       WHERE ($1::text IS NULL OR b.region IN ($1::text, 'All India'))
       ORDER BY b.created_at DESC LIMIT 25`,
      [region],
    ),
    // Campaign ROI: cash and points spent per litre moved through the counter.
    pool.query(
      `SELECT COALESCE(NULLIF(b.campaign, ''), '(no campaign)') AS campaign, COUNT(DISTINCT b.id)::int AS batches,
              SUM(b.total_qr_count)::int AS codes, SUM(b.redeemed_count)::int AS redeemed,
              COALESCE(SUM(s.cash), 0) AS "cashPaid", COALESCE(SUM(s.points), 0)::int AS "pointsIssued", COALESCE(SUM(s.litres), 0) AS litres,
              CASE WHEN COALESCE(SUM(s.litres), 0) > 0 THEN ROUND(SUM(s.cash) / SUM(s.litres), 2) END AS "cashPerLitre"
       FROM qr_batches b
       LEFT JOIN LATERAL (
         SELECT SUM(x.cash_paid) AS cash, SUM(x.points_earned) AS points,
                SUM(CASE WHEN sp.unit IN ('L', 'ML') THEN sp.pack_volume_litres ELSE 0 END) AS litres
         FROM qr_scans x JOIN qr_codes qc ON qc.id = x.qr_code_id JOIN products sp ON sp.id = qc.product_id
         JOIN dealers d ON d.id = x.dealer_id
         WHERE qc.batch_id = b.id AND x.status = 'valid' AND ($1::text IS NULL OR d.region = $1::text) AND ${salesmanDealerSql('d.id', '$2')}) s ON TRUE
       GROUP BY 1 ORDER BY "cashPaid" DESC`,
      [region, salesmanScope(req.admin)],
    ),
    pool.query(
      `SELECT (SELECT COALESCE(SUM(CASE WHEN pr.unit IN ('L', 'ML') THEN pr.pack_volume_litres * x.quantity END), 0)
               FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id JOIN products pr ON pr.id = x.product_id WHERE ${dRegion}) AS "orderedLitres",
              (SELECT COALESCE(SUM(x.value), 0) FROM (${ORDERED}) x JOIN dealers d ON d.id = x.dealer_id WHERE ${dRegion}) AS turnover,
              (SELECT COUNT(*) FROM (${SCANNED}) x JOIN dealers d ON d.id = x.dealer_id WHERE ${dRegion})::int AS scans,
              (SELECT COUNT(DISTINCT x.painter_id) FROM (${SCANNED}) x JOIN dealers d ON d.id = x.dealer_id WHERE ${dRegion})::int AS "activePainters"`,
      p,
    ),
  ]);

  res.json({
    months: q.months,
    region,
    regionLocked: Boolean(regionScope(req.admin)),
    totals: totals.rows[0],
    territory: territory.rows,
    trend: trend.rows,
    skus: skus.rows,
    categoryGaps: gaps.rows,
    topPainters: topPainters.rows,
    topDealers: topDealers.rows,
    batches: batches.rows,
    campaigns: campaigns.rows,
  });
});
