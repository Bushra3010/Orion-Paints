import { config } from '../config.js';
import { pool, type Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';

/**
 * Painter Schemes & Offers. HQ publishes a scheme → every eligible active dealer gets a pending approval →
 * painters mapped to a dealer who approved it see it in the app, opt in, and track progress: their valid
 * coupon scans inside the scheme window (Indian calendar dates, inclusive), summed as litres or points. HQ may limit a
 * scheme to chosen products; the dealer can also leave a single scan out of the painter's schemes at the counter.
 */
export const REWARD_TYPES = ['trip', 'gift', 'tools', 'other'] as const;
export const TARGET_METRICS = ['litres', 'points'] as const;

const TZ = config.timezone;
export const TODAY = `(NOW() AT TIME ZONE '${TZ}')::date`;
/** Scheme window as timestamps; a scheme closed early stops counting at the moment it was closed. */
const WIN_START = `(s.start_date::timestamp AT TIME ZONE '${TZ}')`;
const WIN_END = `LEAST((s.end_date + 1)::timestamp AT TIME ZONE '${TZ}', COALESCE(s.closed_at, 'infinity'::timestamptz))`;

/** draft (HQ only) · upcoming · active · ended (closed by HQ or past its end date). */
export const STATE_SQL = `CASE WHEN s.status = 'draft' THEN 'draft'
  WHEN s.status = 'closed' OR s.end_date < ${TODAY} THEN 'ended'
  WHEN s.start_date > ${TODAY} THEN 'upcoming' ELSE 'active' END`;

/** Units whose pack_volume_litres is a liquid volume (ML packs are stored in litres too, e.g. 900 ML = 0.9). */
export const LITRE_UNITS = `('L', 'ML')`;

/**
 * Whether a product (SQL expression for its id) counts toward scheme `s`: a scheme with no selected products counts
 * every product, otherwise only the selected ones.
 */
export const productCountsSql = (productExpr: string) =>
  `(NOT EXISTS (SELECT 1 FROM scheme_products spx WHERE spx.scheme_id = s.id)
    OR EXISTS (SELECT 1 FROM scheme_products spx WHERE spx.scheme_id = s.id AND spx.product_id = ${productExpr}))`;

/**
 * Progress of one painter (an SQL expression for the painter id) toward scheme `s`: litres of L/ML packs, or points.
 * Only valid scans inside the window, of the scheme's products, that the dealer did not exclude at the counter.
 */
export const progressSql = (painterExpr: string) => `(
  SELECT COALESCE(SUM(CASE WHEN s.target_metric = 'litres'
                           THEN CASE WHEN pr.unit IN ${LITRE_UNITS} THEN pr.pack_volume_litres ELSE 0 END
                           ELSE sc.points_earned END), 0)::float
  FROM qr_scans sc JOIN qr_codes qc ON qc.id = sc.qr_code_id JOIN products pr ON pr.id = qc.product_id
  WHERE sc.painter_id = ${painterExpr} AND sc.status = 'valid' AND sc.count_in_schemes
    AND sc.scanned_at >= ${WIN_START} AND sc.scanned_at < ${WIN_END}
    AND ${productCountsSql('qc.product_id')})`;

/** Products a scheme counts (empty = all products), as a JSON array. */
const PRODUCTS_SQL = `COALESCE((
  SELECT json_agg(json_build_object('id', p.id, 'sku', p.sku, 'name', p.name, 'packSize', p.pack_size, 'unit', p.unit, 'category', p.category)
                  ORDER BY p.name, p.pack_volume_litres, p.sku)
  FROM scheme_products spp JOIN products p ON p.id = spp.product_id WHERE spp.scheme_id = s.id), '[]'::json)`;

/** Banner files are written by the upload endpoint as public/schemes/<uuid>.<ext> and served at /schemes/images/<file>. */
export const SCHEME_COLUMNS = `
  s.id, s.title, s.description, s.reward_type AS "rewardType", s.reward_description AS "rewardDescription",
  CASE WHEN s.banner_key IS NULL THEN NULL ELSE '/schemes/images/' || split_part(s.banner_key, '/', 3) END AS "bannerUrl",
  s.target_metric AS "targetMetric", s.target_value AS "targetValue", s.eligible_regions AS "eligibleRegions",
  s.min_kyc_verified AS "minKycVerified", s.start_date AS "startDate", s.end_date AS "endDate",
  s.status, ${STATE_SQL} AS state, s.published_at AS "publishedAt", s.closed_at AS "closedAt",
  s.created_at AS "createdAt", s.updated_at AS "updatedAt", ${PRODUCTS_SQL} AS products`;

export interface Progress { value: number; target: number; percent: number; achieved: boolean; remaining: number; unit: 'L' | 'Pts' }

export function progressOf(value: number, target: number, metric: string): Progress {
  const v = Math.round(Number(value) * 100) / 100;
  const t = Number(target);
  return {
    value: v,
    target: t,
    percent: t > 0 ? Math.min(100, Math.floor((v / t) * 1000) / 10) : 0,
    achieved: v >= t,
    remaining: Math.max(0, Math.round((t - v) * 100) / 100),
    unit: metric === 'litres' ? 'L' : 'Pts',
  };
}

/**
 * Creates the pending approval rows for published, not-yet-ended schemes and the eligible active dealers that do
 * not have one yet (new dealers, dealers re-activated after a hold). Narrow it with a scheme and/or dealer id.
 * Idempotent; returns the number of rows created.
 */
export async function syncDealerApprovals(opts: { schemeId?: string; dealerId?: string } = {}, q: Queryable = pool): Promise<number> {
  const r = await q.query(
    `INSERT INTO scheme_dealer_approvals (scheme_id, dealer_id)
     SELECT s.id, d.id FROM schemes s
     JOIN dealers d ON d.status = 'active' AND (s.eligible_regions IS NULL OR d.region = ANY(s.eligible_regions))
     WHERE s.status = 'published' AND s.end_date >= ${TODAY}
       AND ($1::uuid IS NULL OR s.id = $1) AND ($2::uuid IS NULL OR d.id = $2)
     ON CONFLICT DO NOTHING`,
    [opts.schemeId ?? null, opts.dealerId ?? null],
  );
  return r.rowCount ?? 0;
}

export async function loadScheme(id: string, q: Queryable = pool) {
  const { rows } = await q.query(
    `SELECT ${SCHEME_COLUMNS}, s.banner_key AS "bannerKey", cu.name AS "createdByName"
     FROM schemes s LEFT JOIN internal_users cu ON cu.id = s.created_by WHERE s.id = $1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Scheme not found');
  return rows[0] as Record<string, unknown> & { id: string; status: string; state: string; bannerKey: string | null; targetMetric: string; targetValue: number; products: SchemeProduct[] };
}

/** Drops the internal storage key before a scheme leaves the API. */
export function publicScheme<T extends Record<string, unknown>>(s: T): Omit<T, 'bannerKey'> {
  const { bannerKey: _omit, ...rest } = s;
  void _omit;
  return rest;
}

/** Schemes a painter can see: published (or closed) and approved by the painter's mapped dealer. */
export async function painterSchemes(painter: { id: string; mapped_dealer_id: string | null }, schemeId?: string) {
  if (!painter.mapped_dealer_id) return [];
  const { rows } = await pool.query(
    `SELECT ${SCHEME_COLUMNS}, sp.joined_at AS "joinedAt", ${progressSql('$1')} AS "progressValue"
     FROM schemes s
     JOIN scheme_dealer_approvals a ON a.scheme_id = s.id AND a.dealer_id = $2 AND a.status = 'approved'
     LEFT JOIN scheme_participants sp ON sp.scheme_id = s.id AND sp.painter_id = $1
     WHERE s.status IN ('published', 'closed')
       AND ($3::uuid IS NULL OR s.id = $3)
       -- Ended schemes stay on the list for 30 days, or for good if the painter took part.
       AND (sp.painter_id IS NOT NULL OR LEAST(s.end_date, COALESCE((s.closed_at AT TIME ZONE '${TZ}')::date, s.end_date)) >= ${TODAY} - 30)
     ORDER BY CASE ${STATE_SQL} WHEN 'active' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END, s.end_date, s.title`,
    [painter.id, painter.mapped_dealer_id, schemeId ?? null],
  );
  return rows;
}

export function joinBlockers(scheme: { state: string; minKycVerified: boolean }, painter: { status: string; kyc_status: string }) {
  const blockers: { code: string; message: string }[] = [];
  if (scheme.state === 'ended') blockers.push({ code: 'scheme_ended', message: 'This scheme has ended' });
  if (painter.status !== 'active') blockers.push({ code: 'painter_on_hold', message: 'Your account is on hold. Please contact your dealer.' });
  if (scheme.minKycVerified && painter.kyc_status !== 'verified') {
    blockers.push({ code: 'kyc_not_verified', message: 'Only KYC-verified painters can join this scheme. Please complete your KYC with your dealer.' });
  }
  return blockers;
}

export interface SchemeProduct { id: string; sku: string; name: string; packSize: string; unit: string; category: string }

/**
 * Running schemes a scan of `productId` by this painter at this dealer would count toward: active (in its window,
 * not closed), joined by the painter, approved by the dealer, and counting this product. A litres scheme only counts
 * volume packs (L/ML), so a Kg pack does not add to it. Drives the "add to the running scheme?" question.
 */
export async function runningSchemesForScan(
  q: Queryable, p: { painterId: string; dealerId: string; productId: string },
): Promise<{ id: string; title: string }[]> {
  const { rows } = await q.query(
    `SELECT s.id, s.title FROM schemes s
     JOIN scheme_participants sp ON sp.scheme_id = s.id AND sp.painter_id = $1
     JOIN scheme_dealer_approvals a ON a.scheme_id = s.id AND a.dealer_id = $2 AND a.status = 'approved'
     WHERE ${STATE_SQL} = 'active'
       AND ${productCountsSql('$3::uuid')}
       AND (s.target_metric <> 'litres' OR EXISTS (SELECT 1 FROM products pr WHERE pr.id = $3 AND pr.unit IN ${LITRE_UNITS}))
     ORDER BY s.end_date, s.title`,
    [p.painterId, p.dealerId, p.productId],
  );
  return rows;
}
