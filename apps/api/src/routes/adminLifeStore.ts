import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { imageExt, removeStored, saveFile, singleUpload } from '../lib/storage.js';
import { dealerScope, regionGuard, requirePermission } from '../middleware/auth.js';
import { loadRewardOrder, LS_PRODUCT_SELECT, REWARD_ORDER_SELECT, updateRewardOrder } from '../services/lifeStore.js';

/** Module 4: Orion Life Store catalogue CRUD. */
export const adminLifeStoreRouter = Router();

/** Image paths written by the upload endpoint; these files belong to us and are removed with the item. */
const OWN_IMAGE = /^\/life-store\/images\/([0-9a-f-]{36}\.(?:jpg|png|webp))$/;

const spec = z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(200) });
const itemSchema = z.object({
  name: z.string().trim().min(2).max(160),
  category: z.enum(config.lifeStore.categories),
  pointsPrice: z.number().int().min(1).max(10_000_000),
  stock: z.number().int().min(0).max(1_000_000),
  tag: z.string().trim().max(40).nullish(),
  imageUrl: z.string().trim().max(500)
    .refine((u) => OWN_IMAGE.test(u) || /^https:\/\/[^\s]+$/.test(u), 'Image URL must be an https:// link or an uploaded image').nullish(),
  description: z.string().trim().max(2000).nullish(),
  specifications: z.array(spec).max(20).default([]),
  rating: z.number().min(0).max(5).multipleOf(0.1).nullish(),
  active: z.boolean().default(true),
});
const COLUMNS: Record<keyof z.infer<typeof itemSchema>, string> = {
  name: 'name', category: 'category', pointsPrice: 'points_price', stock: 'stock', tag: 'tag', imageUrl: 'image_url',
  description: 'description', specifications: 'specifications', rating: 'rating', active: 'active',
};
const toDb = (k: string, v: unknown) => (k === 'specifications' ? JSON.stringify(v ?? []) : v ?? null);

const ownImageKey = (url: string | null | undefined) => {
  const m = url ? OWN_IMAGE.exec(url) : null;
  return m ? `public/life-store/${m[1]}` : null;
};

adminLifeStoreRouter.get('/products', requirePermission('lifeStore', 'view'), async (req, res) => {
  const q = z.object({
    search: z.string().trim().max(80).optional(),
    category: z.enum(config.lifeStore.categories).optional(),
    view: z.enum(['live', 'hidden', 'out_of_stock', 'archived', 'all']).default('all'),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.view === 'archived') where.push('archived_at IS NOT NULL');
  else {
    where.push('archived_at IS NULL');
    if (q.view === 'live') where.push('active AND stock > 0');
    if (q.view === 'hidden') where.push('NOT active');
    if (q.view === 'out_of_stock') where.push('active AND stock = 0');
  }
  if (q.category) {
    params.push(q.category);
    where.push(`category = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(name ILIKE $${params.length} OR tag ILIKE $${params.length})`);
  }
  const [list, stats] = await Promise.all([
    pool.query(
      `SELECT lp.*, COALESCE(sold.qty, 0)::int AS "unitsRedeemed" FROM (${LS_PRODUCT_SELECT} WHERE ${where.join(' AND ')}) lp
       LEFT JOIN (SELECT i.life_store_product_id AS pid, SUM(i.quantity) AS qty FROM reward_order_items i
                  JOIN reward_orders o ON o.id = i.reward_order_id AND o.status <> 'cancelled' GROUP BY 1) sold ON sold.pid = lp.id
       ORDER BY lp.category, lp.name`,
      params,
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE archived_at IS NULL)::int AS total,
              COUNT(*) FILTER (WHERE archived_at IS NULL AND active AND stock > 0)::int AS live,
              COUNT(*) FILTER (WHERE archived_at IS NULL AND active AND stock = 0)::int AS "outOfStock",
              COUNT(*) FILTER (WHERE archived_at IS NULL AND NOT active)::int AS hidden,
              COUNT(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
              COUNT(*) FILTER (WHERE archived_at IS NULL AND active AND stock BETWEEN 1 AND 5)::int AS "lowStock"
       FROM life_store_products`,
    ),
  ]);
  res.json({ products: list.rows, stats: stats.rows[0], categories: config.lifeStore.categories });
});

adminLifeStoreRouter.post('/products', requirePermission('lifeStore', 'edit'), async (req, res) => {
  const body = itemSchema.parse(req.body);
  const keys = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
  const { rows } = await pool.query(
    `INSERT INTO life_store_products (${keys.map((k) => COLUMNS[k]).join(', ')})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    keys.map((k) => toDb(k, body[k])),
  );
  await auditFromReq(req, { action: 'life_store.create', entityType: 'life_store_product', entityId: rows[0].id, metadata: { name: body.name } });
  const created = await pool.query(`${LS_PRODUCT_SELECT} WHERE id = $1`, [rows[0].id]);
  res.status(201).json({ product: created.rows[0] });
});

const update: RequestHandler = async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = itemSchema.partial().parse(req.body);
  const keys = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((k) => k in req.body && body[k] !== undefined);
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  const before = await pool.query(`SELECT image_url, archived_at FROM life_store_products WHERE id = $1`, [id]);
  if (!before.rows[0]) throw new HttpError(404, 'not_found', 'Item not found');
  if (before.rows[0].archived_at) throw new HttpError(409, 'archived', 'This item was removed from the store and cannot be edited');
  await pool.query(
    `UPDATE life_store_products SET ${keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
    [id, ...keys.map((k) => toDb(k, body[k]))],
  );
  if (keys.includes('imageUrl') && before.rows[0].image_url !== body.imageUrl) await removeStored(ownImageKey(before.rows[0].image_url));
  await auditFromReq(req, { action: 'life_store.update', entityType: 'life_store_product', entityId: id,
    metadata: Object.fromEntries(keys.filter((k) => ['pointsPrice', 'stock', 'active'].includes(k)).map((k) => [k, body[k]])) });
  const updated = await pool.query(`${LS_PRODUCT_SELECT} WHERE id = $1`, [id]);
  res.json({ product: updated.rows[0] });
};
adminLifeStoreRouter.patch('/products/:id', requirePermission('lifeStore', 'edit'), update);
adminLifeStoreRouter.put('/products/:id', requirePermission('lifeStore', 'edit'), update); // PRD §7.4 spelling

/** Delete: items that were ever ordered are archived (hidden everywhere, history intact); unused items are deleted. */
adminLifeStoreRouter.delete('/products/:id', requirePermission('lifeStore', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const cur = await pool.query(`SELECT image_url, archived_at FROM life_store_products WHERE id = $1`, [id]);
  if (!cur.rows[0]) throw new HttpError(404, 'not_found', 'Item not found');
  const used = await pool.query(`SELECT EXISTS (SELECT 1 FROM reward_order_items WHERE life_store_product_id = $1) AS used`, [id]);
  if (used.rows[0].used) {
    await pool.query(`UPDATE life_store_products SET archived_at = COALESCE(archived_at, NOW()), active = FALSE, updated_at = NOW() WHERE id = $1`, [id]);
    await auditFromReq(req, { action: 'life_store.archive', entityType: 'life_store_product', entityId: id });
    res.json({ removed: false, archived: true, message: 'Item has orders, so it was removed from the store and archived instead of deleted.' });
    return;
  }
  await pool.query(`DELETE FROM life_store_products WHERE id = $1`, [id]);
  await removeStored(ownImageKey(cur.rows[0].image_url));
  await auditFromReq(req, { action: 'life_store.delete', entityType: 'life_store_product', entityId: id });
  res.json({ removed: true });
});

/** Product photo upload (JPEG/PNG/WebP up to 2 MB, checked by content). Replaces the item's image. */
adminLifeStoreRouter.post('/products/:id/image', requirePermission('lifeStore', 'edit'),
  singleUpload('image', config.uploads.imageMaxBytes), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const file = req.file;
    if (!file) throw new HttpError(400, 'validation_error', 'image: Choose an image file');
    const ext = imageExt(file.buffer);
    if (!ext) throw new HttpError(415, 'unsupported_file', 'Only JPEG, PNG or WebP images are accepted');
    const cur = await pool.query(`SELECT image_url, archived_at FROM life_store_products WHERE id = $1`, [id]);
    if (!cur.rows[0]) throw new HttpError(404, 'not_found', 'Item not found');
    if (cur.rows[0].archived_at) throw new HttpError(409, 'archived', 'This item was removed from the store');
    const key = await saveFile('public/life-store', ext, file.buffer);
    const url = `/life-store/images/${key.split('/').pop()}`;
    await pool.query(`UPDATE life_store_products SET image_url = $2, updated_at = NOW() WHERE id = $1`, [id, url]);
    await removeStored(ownImageKey(cur.rows[0].image_url));
    await auditFromReq(req, { action: 'life_store.image', entityType: 'life_store_product', entityId: id });
    const updated = await pool.query(`${LS_PRODUCT_SELECT} WHERE id = $1`, [id]);
    res.json({ product: updated.rows[0] });
  });

/** Module 3, sub-view 2: Life Store reward orders (painter → HQ fulfilment). */
export const adminRewardOrdersRouter = Router();
// Salesmen only see reward orders of painters mapped to their dealers (404 otherwise).
adminRewardOrdersRouter.param('id', regionGuard(
  `SELECT d.salesman_id FROM reward_orders o JOIN painters p ON p.id = o.painter_id LEFT JOIN dealers d ON d.id = p.mapped_dealer_id WHERE o.id = $1`));

adminRewardOrdersRouter.get('/', requirePermission('lifeStore', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum(['confirmed', 'processing', 'dispatched', 'delivered', 'cancelled', 'open', 'all']).default('all'),
    search: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status === 'open') where.push(`o.status IN ('confirmed', 'processing', 'dispatched')`);
  else if (q.status !== 'all') {
    params.push(q.status);
    where.push(`o.status = $${params.length}::reward_order_status`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(o.order_number ILIKE $${params.length} OR p.name ILIKE $${params.length} OR p.phone LIKE $${params.length} OR o.tracking_number ILIKE $${params.length})`);
  }
  const mine = dealerScope(req.admin, 'p.mapped_dealer_id', params);
  if (mine) where.push(mine);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countParams: unknown[] = [];
  const countScope = dealerScope(req.admin, 'p.mapped_dealer_id', countParams);
  const [list, total, counts] = await Promise.all([
    pool.query(`${REWARD_ORDER_SELECT} ${w} ORDER BY o.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize]),
    pool.query(`SELECT COUNT(*)::int AS n FROM reward_orders o JOIN painters p ON p.id = o.painter_id ${w}`, params),
    pool.query(`SELECT o.status, COUNT(*)::int AS n, COALESCE(SUM(o.total_points), 0)::int AS points
                FROM reward_orders o JOIN painters p ON p.id = o.painter_id ${countScope ? `WHERE ${countScope}` : ''} GROUP BY o.status`, countParams),
  ]);
  res.json({ orders: list.rows, total: total.rows[0].n, page: q.page, pageSize: q.pageSize, statusCounts: counts.rows });
});

adminRewardOrdersRouter.get('/:id', requirePermission('lifeStore', 'view'), async (req, res) => {
  res.json({ order: await loadRewardOrder(z.string().uuid().parse(req.params.id)) });
});

adminRewardOrdersRouter.patch('/:id', requirePermission('lifeStore', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({
    status: z.enum(['processing', 'dispatched', 'delivered', 'cancelled']),
    carrier: z.string().trim().min(2).max(80).optional(),
    trackingNumber: z.string().trim().min(3).max(80).optional(),
    cancelReason: z.string().trim().min(3).max(500).optional(),
  }).parse(req.body);
  if (body.status === 'cancelled' && !req.admin!.permissions.lifeStore?.approve) {
    throw new HttpError(403, 'forbidden', 'Requires permission lifeStore.approve to cancel an order and refund points');
  }
  const t = await updateRewardOrder(id, body, req.admin!.id);
  await auditFromReq(req, { action: `reward_order.${t.to}`, entityType: 'reward_order', entityId: id,
    metadata: { from: t.from, orderNumber: t.orderNumber, carrier: body.carrier, trackingNumber: body.trackingNumber, reason: body.cancelReason } });
  res.json({ order: await loadRewardOrder(id) });
});
