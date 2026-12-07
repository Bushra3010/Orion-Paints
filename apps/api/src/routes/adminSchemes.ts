import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { csvRow } from '../lib/export.js';
import { HttpError } from '../lib/errors.js';
import { imageExt, removeStored, saveFile, singleUpload } from '../lib/storage.js';
import { requirePermission, salesmanDealerSql, salesmanScope } from '../middleware/auth.js';
import {
  loadScheme, progressOf, progressSql, publicScheme, REWARD_TYPES, SCHEME_COLUMNS, STATE_SQL, syncDealerApprovals, TARGET_METRICS,
} from '../services/schemes.js';
import { REGIONS } from './adminDealers.js';

/** Painter Schemes & Offers: HQ creates schemes, publishes them to dealers, and follows approvals and progress. */
export const adminSchemesRouter = Router();

const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'Invalid date');
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

const schemeSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: optText(4000),
  rewardType: z.enum(REWARD_TYPES),
  rewardDescription: z.string().trim().min(2).max(500),
  targetMetric: z.enum(TARGET_METRICS),
  targetValue: z.number().positive().max(10_000_000),
  // null or [] = all regions.
  eligibleRegions: z.array(z.enum(REGIONS)).max(REGIONS.length).nullish()
    .transform((r) => (r && r.length ? [...new Set(r)].sort() : null)),
  minKycVerified: z.boolean().default(false),
  startDate: date,
  endDate: date,
});
type SchemeBody = z.infer<typeof schemeSchema>;
const COLUMNS: Record<keyof SchemeBody, string> = {
  title: 'title', description: 'description', rewardType: 'reward_type', rewardDescription: 'reward_description',
  targetMetric: 'target_metric', targetValue: 'target_value', eligibleRegions: 'eligible_regions', minKycVerified: 'min_kyc_verified',
  startDate: 'start_date', endDate: 'end_date',
};
/** Products whose scans count; null or [] = every product. Stored in scheme_products, not on the scheme row. */
const productIdsSchema = z.array(z.string().uuid()).max(500).nullish()
  .transform((ids) => [...new Set(ids ?? [])].sort());
const createSchema = schemeSchema.extend({ productIds: productIdsSchema });

/**
 * Checks that newly selected products exist, are active and loyalty-eligible. Ids already on the scheme are not
 * re-checked, so a product that was later discontinued does not block saving the scheme's other fields.
 */
async function checkProducts(ids: string[], already: string[] = []) {
  const added = ids.filter((x) => !already.includes(x));
  if (!added.length) return;
  const { rows } = await pool.query(`SELECT id FROM products WHERE id = ANY($1::uuid[]) AND active AND eligible_loyalty`, [added]);
  if (rows.length !== added.length) {
    throw new HttpError(400, 'validation_error', 'productIds: Pick active, loyalty-eligible products only');
  }
}

async function setProducts(q: Queryable, schemeId: string, ids: string[]) {
  await q.query(`DELETE FROM scheme_products WHERE scheme_id = $1 AND NOT (product_id = ANY($2::uuid[]))`, [schemeId, ids]);
  if (ids.length) {
    await q.query(`INSERT INTO scheme_products (scheme_id, product_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [schemeId, ids]);
  }
}

/** After publishing, dealers have decided on these terms, so they are fixed (the product selection too). */
const LOCKED_AFTER_PUBLISH: (keyof SchemeBody)[] = ['targetMetric', 'targetValue', 'eligibleRegions', 'minKycVerified', 'startDate'];

const id = () => z.string().uuid();

const LIST_SELECT = `
  SELECT ${SCHEME_COLUMNS}, cu.name AS "createdByName",
         COALESCE(ap.approved, 0)::int AS "dealersApproved", COALESCE(ap.pending, 0)::int AS "dealersPending",
         COALESCE(ap.declined, 0)::int AS "dealersDeclined",
         (SELECT COUNT(*) FROM scheme_participants sp WHERE sp.scheme_id = s.id)::int AS participants,
         (SELECT COUNT(*) FROM scheme_participants sp WHERE sp.scheme_id = s.id AND ${progressSql('sp.painter_id')} >= s.target_value)::int AS achievers
  FROM schemes s
  LEFT JOIN internal_users cu ON cu.id = s.created_by
  LEFT JOIN (SELECT scheme_id, COUNT(*) FILTER (WHERE status = 'approved') AS approved, COUNT(*) FILTER (WHERE status = 'pending') AS pending,
                    COUNT(*) FILTER (WHERE status = 'declined') AS declined
             FROM scheme_dealer_approvals GROUP BY scheme_id) ap ON ap.scheme_id = s.id`;

adminSchemesRouter.get('/', requirePermission('schemes', 'view'), async (req, res) => {
  const q = z.object({
    view: z.enum(['all', 'draft', 'active', 'upcoming', 'ended']).default('all'),
    search: z.string().trim().max(80).optional(),
  }).parse(req.query);
  await syncDealerApprovals(); // dealers added since publishing get their pending row
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.view !== 'all') {
    params.push(q.view);
    where.push(`${STATE_SQL} = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(s.title ILIKE $${params.length} OR s.reward_description ILIKE $${params.length})`);
  }
  const [list, counts] = await Promise.all([
    pool.query(`${LIST_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE ${STATE_SQL} WHEN 'active' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, s.start_date DESC, s.created_at DESC`, params),
    pool.query(`SELECT ${STATE_SQL} AS state, COUNT(*)::int AS n FROM schemes s GROUP BY 1`),
  ]);
  const c = Object.fromEntries(counts.rows.map((r) => [r.state, r.n]));
  res.json({
    schemes: list.rows,
    counts: {
      all: counts.rows.reduce((a, r) => a + r.n, 0),
      draft: c.draft ?? 0, active: c.active ?? 0, upcoming: c.upcoming ?? 0, ended: c.ended ?? 0,
    },
    regions: REGIONS,
    rewardTypes: REWARD_TYPES,
  });
});

/** Products HQ can pick for a scheme: active and loyalty-eligible, grouped by category in the form. */
adminSchemesRouter.get('/products', requirePermission('schemes', 'view'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, sku, name, category, pack_size AS "packSize", unit FROM products
     WHERE active AND eligible_loyalty ORDER BY category, name, pack_volume_litres, sku`,
  );
  res.json({ products: rows });
});

adminSchemesRouter.post('/', requirePermission('schemes', 'edit'), async (req, res) => {
  const body = createSchema.parse(req.body);
  if (body.endDate < body.startDate) throw new HttpError(400, 'validation_error', 'endDate: End date must be on or after the start date');
  await checkProducts(body.productIds);
  const keys = Object.keys(COLUMNS) as (keyof SchemeBody)[];
  const rows = await withTransaction(async (c) => {
    const r = await c.query(
      `INSERT INTO schemes (${keys.map((k) => COLUMNS[k]).join(', ')}, created_by, updated_by)
       VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}, $${keys.length + 1}) RETURNING id`,
      [...keys.map((k) => body[k] ?? null), req.admin!.id],
    );
    await setProducts(c, r.rows[0].id, body.productIds);
    return r.rows;
  });
  await auditFromReq(req, { action: 'scheme.create', entityType: 'scheme', entityId: rows[0].id,
    metadata: { title: body.title, products: body.productIds.length || 'all' } });
  res.status(201).json({ scheme: publicScheme(await loadScheme(rows[0].id)) });
});

adminSchemesRouter.get('/:id', requirePermission('schemes', 'view'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const scheme = await loadScheme(schemeId);
  await syncDealerApprovals({ schemeId });
  const [dealers, participants] = await Promise.all([
    pool.query(
      `SELECT d.id AS "dealerId", d.code, d.name, d.city, d.region, d.status AS "dealerStatus",
              a.status, a.note, a.decided_at AS "decidedAt", a.created_at AS "sentAt",
              (SELECT COUNT(*) FROM painters p WHERE p.mapped_dealer_id = d.id AND p.status <> 'archived')::int AS painters,
              (SELECT COUNT(*) FROM scheme_participants sp JOIN painters p ON p.id = sp.painter_id
               WHERE sp.scheme_id = a.scheme_id AND p.mapped_dealer_id = d.id)::int AS joined
       FROM scheme_dealer_approvals a JOIN dealers d ON d.id = a.dealer_id
       WHERE a.scheme_id = $1 AND ${salesmanDealerSql('d.id', '$2')}
       ORDER BY CASE a.status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, d.name`,
      [schemeId, salesmanScope(req.admin)],
    ),
    participantRows(schemeId, salesmanScope(req.admin)),
  ]);
  const d = dealers.rows;
  res.json({
    scheme: publicScheme(scheme),
    stats: {
      dealersApproved: d.filter((x) => x.status === 'approved').length,
      dealersPending: d.filter((x) => x.status === 'pending').length,
      dealersDeclined: d.filter((x) => x.status === 'declined').length,
      participants: participants.length,
      achievers: participants.filter((p) => p.progress.achieved).length,
    },
    dealers: d,
    participants,
  });
});

/** `salesmanId`: only painters of that salesman's dealers (null = everyone). */
async function participantRows(schemeId: string, salesmanId: string | null = null) {
  const { rows } = await pool.query(
    `SELECT p.id AS "painterId", p.name, p.phone, p.city, p.region, p.kyc_status AS "kycStatus", p.status AS "painterStatus",
            d.id AS "dealerId", d.code AS "dealerCode", d.name AS "dealerName", sp.joined_at AS "joinedAt",
            s.target_metric AS "targetMetric", s.target_value AS "targetValue", ${progressSql('p.id')} AS value
     FROM scheme_participants sp
     JOIN schemes s ON s.id = sp.scheme_id
     JOIN painters p ON p.id = sp.painter_id
     LEFT JOIN dealers d ON d.id = p.mapped_dealer_id
     WHERE sp.scheme_id = $1 AND ${salesmanDealerSql('p.mapped_dealer_id', '$2')}
     ORDER BY value DESC, sp.joined_at`,
    [schemeId, salesmanId],
  );
  return rows.map(({ targetMetric, targetValue, value, ...r }) => ({ ...r, progress: progressOf(value, targetValue, targetMetric) }));
}

adminSchemesRouter.patch('/:id', requirePermission('schemes', 'edit'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const { productIds: rawProducts, ...rest } = (req.body ?? {}) as Record<string, unknown>;
  const body = schemeSchema.partial().parse(rest);
  const keys = (Object.keys(COLUMNS) as (keyof SchemeBody)[]).filter((k) => k in rest && body[k] !== undefined);
  const productIds = rawProducts === undefined ? undefined : productIdsSchema.parse(rawProducts);
  if (!keys.length && productIds === undefined) throw new HttpError(400, 'validation_error', 'No fields to update');
  const cur = await loadScheme(schemeId);
  if (cur.status === 'closed') throw new HttpError(409, 'scheme_closed', 'This scheme is closed and cannot be edited');
  const curProducts = cur.products.map((p) => p.id).sort();
  const productsChanged = productIds !== undefined && JSON.stringify(productIds) !== JSON.stringify(curProducts);
  if (cur.status === 'published') {
    const same = (k: keyof SchemeBody) => JSON.stringify(body[k] ?? null) === JSON.stringify(cur[k] ?? null);
    const changed: string[] = LOCKED_AFTER_PUBLISH.filter((k) => keys.includes(k) && !same(k));
    if (productsChanged) changed.push('productIds');
    if (changed.length) {
      throw new HttpError(409, 'scheme_locked', 'Target, products, eligibility and start date cannot change after the scheme is published', { fields: changed });
    }
  }
  if (productsChanged) await checkProducts(productIds!, curProducts);
  const start = body.startDate ?? (cur.startDate as string);
  const end = body.endDate ?? (cur.endDate as string);
  if (end < start) throw new HttpError(400, 'validation_error', 'endDate: End date must be on or after the start date');
  if (cur.status === 'published' && body.endDate !== undefined && body.endDate !== cur.endDate && end < todayIst()) {
    throw new HttpError(400, 'validation_error', 'endDate: A live scheme cannot end in the past — close it instead');
  }
  await withTransaction(async (c) => {
    await c.query(
      `UPDATE schemes SET ${keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}, `).join('')}updated_by = $${keys.length + 2}, updated_at = NOW() WHERE id = $1`,
      [schemeId, ...keys.map((k) => body[k] ?? null), req.admin!.id],
    );
    if (productsChanged) await setProducts(c, schemeId, productIds!);
  });
  if (cur.status === 'published' && keys.includes('endDate')) await syncDealerApprovals({ schemeId });
  await auditFromReq(req, { action: 'scheme.update', entityType: 'scheme', entityId: schemeId,
    metadata: { fields: productsChanged ? [...keys, 'productIds'] : keys } });
  res.json({ scheme: publicScheme(await loadScheme(schemeId)) });
});

/** Only drafts can be deleted; published schemes have dealer decisions and participants, so they are closed instead. */
adminSchemesRouter.delete('/:id', requirePermission('schemes', 'edit'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const cur = await loadScheme(schemeId);
  if (cur.status !== 'draft') throw new HttpError(409, 'not_draft', 'Only draft schemes can be deleted. Close a published scheme instead.');
  await pool.query(`DELETE FROM schemes WHERE id = $1`, [schemeId]);
  await removeStored(cur.bannerKey);
  await auditFromReq(req, { action: 'scheme.delete', entityType: 'scheme', entityId: schemeId, metadata: { title: cur.title } });
  res.json({ removed: true });
});

/** Publish: the scheme goes to every eligible active dealer as a pending approval. Painters see nothing until their dealer approves. */
adminSchemesRouter.post('/:id/publish', requirePermission('schemes', 'approve'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const dealersNotified = await withTransaction(async (c) => {
    const { rows } = await c.query(`SELECT status, end_date AS "endDate" FROM schemes WHERE id = $1 FOR UPDATE`, [schemeId]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'Scheme not found');
    if (rows[0].status !== 'draft') throw new HttpError(409, 'not_draft', 'Only a draft scheme can be published');
    if (rows[0].endDate < todayIst()) throw new HttpError(409, 'scheme_expired', 'The end date has passed — change the dates before publishing');
    await c.query(`UPDATE schemes SET status = 'published', published_at = NOW(), updated_by = $2, updated_at = NOW() WHERE id = $1`, [schemeId, req.admin!.id]);
    const n = await syncDealerApprovals({ schemeId }, c);
    await auditFromReq(req, { action: 'scheme.publish', entityType: 'scheme', entityId: schemeId, metadata: { dealers: n } }, c);
    return n;
  });
  res.json({ scheme: publicScheme(await loadScheme(schemeId)), dealersNotified });
});

adminSchemesRouter.post('/:id/close', requirePermission('schemes', 'approve'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const r = await pool.query(
    `UPDATE schemes SET status = 'closed', closed_at = NOW(), updated_by = $2, updated_at = NOW() WHERE id = $1 AND status = 'published' RETURNING id`,
    [schemeId, req.admin!.id],
  );
  if (!r.rowCount) {
    await loadScheme(schemeId); // 404 when missing
    throw new HttpError(409, 'not_published', 'Only a published scheme can be closed');
  }
  await auditFromReq(req, { action: 'scheme.close', entityType: 'scheme', entityId: schemeId });
  res.json({ scheme: publicScheme(await loadScheme(schemeId)) });
});

/** Banner image (JPEG/PNG/WebP up to 2 MB, checked by content); replaces the previous one. Served publicly. */
adminSchemesRouter.post('/:id/banner', requirePermission('schemes', 'edit'),
  singleUpload('image', config.uploads.imageMaxBytes), async (req, res) => {
    const schemeId = id().parse(req.params.id);
    const file = req.file;
    if (!file) throw new HttpError(400, 'validation_error', 'image: Choose an image file');
    const ext = imageExt(file.buffer);
    if (!ext) throw new HttpError(415, 'unsupported_file', 'Only JPEG, PNG or WebP images are accepted');
    const cur = await loadScheme(schemeId);
    if (cur.status === 'closed') throw new HttpError(409, 'scheme_closed', 'This scheme is closed and cannot be edited');
    const key = await saveFile('public/schemes', ext, file.buffer);
    await pool.query(`UPDATE schemes SET banner_key = $2, updated_by = $3, updated_at = NOW() WHERE id = $1`, [schemeId, key, req.admin!.id]);
    await removeStored(cur.bannerKey);
    await auditFromReq(req, { action: 'scheme.banner', entityType: 'scheme', entityId: schemeId });
    res.json({ scheme: publicScheme(await loadScheme(schemeId)) });
  });

adminSchemesRouter.delete('/:id/banner', requirePermission('schemes', 'edit'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const cur = await loadScheme(schemeId);
  if (cur.status === 'closed') throw new HttpError(409, 'scheme_closed', 'This scheme is closed and cannot be edited');
  await pool.query(`UPDATE schemes SET banner_key = NULL, updated_by = $2, updated_at = NOW() WHERE id = $1`, [schemeId, req.admin!.id]);
  await removeStored(cur.bannerKey);
  await auditFromReq(req, { action: 'scheme.banner_remove', entityType: 'scheme', entityId: schemeId });
  res.json({ scheme: publicScheme(await loadScheme(schemeId)) });
});

/** Participants with their progress, as CSV. */
adminSchemesRouter.get('/:id/export', requirePermission('schemes', 'export'), async (req, res) => {
  const schemeId = id().parse(req.params.id);
  const scheme = await loadScheme(schemeId);
  const rows = await participantRows(schemeId, salesmanScope(req.admin));
  const ist = (d: Date) => new Date(d).toLocaleString('en-IN', { timeZone: config.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const lines = [
    csvRow(['Painter', 'Phone', 'City', 'Region', 'KYC', 'Dealer code', 'Dealer', 'Joined (IST)', 'Target', 'Achieved', 'Unit', 'Progress %', 'Target reached']),
    ...rows.map((r) => csvRow([r.name, r.phone, r.city, r.region, r.kycStatus, r.dealerCode ?? '', r.dealerName ?? '', ist(r.joinedAt),
      r.progress.target, r.progress.value, r.progress.unit, r.progress.percent, r.progress.achieved ? 'Yes' : 'No'])),
  ];
  await auditFromReq(req, { action: 'scheme.export', entityType: 'scheme', entityId: schemeId, metadata: { rows: rows.length } });
  const slug = String(scheme.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'scheme';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-scheme-${slug}-participants-${todayIst()}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('﻿' + lines.join('\r\n') + '\r\n');
});

