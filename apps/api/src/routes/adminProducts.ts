import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';

export const adminProductsRouter = Router();

export const PRODUCT_CATEGORIES = [
  'Interior Emulsion',
  'Interior Washable Emulsion',
  'Interior Luxury Emulsion',
  'Exterior Emulsion',
  'Exterior Premium Emulsion',
  'Hi-Gloss Enamel',
  'Cement (Powder)',
  'Other',
] as const;

const money = z.number().nonnegative().max(9_999_999).multipleOf(0.01);
const productSchema = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and hyphens only').toUpperCase(),
  name: z.string().trim().min(2).max(180),
  category: z.enum(PRODUCT_CATEGORIES),
  packSize: z.string().trim().min(1).max(40),
  unit: z.enum(['L', 'Kg', 'ML']),
  packVolumeLitres: z.number().positive().max(999_999),
  mrp: money,
  dealerPrice: money,
  defaultCashValue: money,
  defaultPointsValue: z.number().int().nonnegative().max(1_000_000),
  eligibleLoyalty: z.boolean().default(true),
  active: z.boolean().default(true),
  colorSwatch: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#FFB703'),
  description: z.string().max(2000).nullish(),
});

const COLUMNS: Record<keyof z.infer<typeof productSchema>, string> = {
  sku: 'sku',
  name: 'name',
  category: 'category',
  packSize: 'pack_size',
  unit: 'unit',
  packVolumeLitres: 'pack_volume_litres',
  mrp: 'mrp',
  dealerPrice: 'dealer_price',
  defaultCashValue: 'default_cash_value',
  defaultPointsValue: 'default_points_value',
  eligibleLoyalty: 'eligible_loyalty',
  active: 'active',
  colorSwatch: 'color_swatch',
  description: 'description',
};

const SELECT = `SELECT id, sku, name, category, pack_size AS "packSize", unit, pack_volume_litres AS "packVolumeLitres",
  mrp, dealer_price AS "dealerPrice", default_cash_value AS "defaultCashValue", default_points_value AS "defaultPointsValue",
  eligible_loyalty AS "eligibleLoyalty", active, color_swatch AS "colorSwatch", description, created_at AS "createdAt"
  FROM products`;

adminProductsRouter.get('/', requirePermission('products', 'view'), async (req, res) => {
  const q = z
    .object({ search: z.string().max(100).optional(), category: z.string().max(80).optional(), active: z.enum(['true', 'false']).optional() })
    .parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(sku ILIKE $${params.length} OR name ILIKE $${params.length})`);
  }
  if (q.category) {
    params.push(q.category);
    where.push(`category = $${params.length}`);
  }
  if (q.active) {
    params.push(q.active === 'true');
    where.push(`active = $${params.length}`);
  }
  const { rows } = await pool.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY category, name`, params);
  res.json({ products: rows, categories: PRODUCT_CATEGORIES });
});

adminProductsRouter.post('/', requirePermission('products', 'edit'), async (req, res) => {
  const body = productSchema.parse(req.body);
  if (body.dealerPrice > body.mrp) throw new HttpError(400, 'validation_error', 'Dealer price cannot exceed MRP');
  const keys = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
  const { rows } = await pool.query(
    `INSERT INTO products (${keys.map((k) => COLUMNS[k]).join(', ')})
     VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    keys.map((k) => body[k] ?? null),
  );
  await auditFromReq(req, { action: 'product.create', entityType: 'product', entityId: rows[0].id, metadata: { sku: body.sku } });
  const created = await pool.query(`${SELECT} WHERE id = $1`, [rows[0].id]);
  res.status(201).json({ product: created.rows[0] });
});

adminProductsRouter.patch('/:id', requirePermission('products', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  // Re-declare without defaults so omitted fields are left untouched.
  const body = productSchema.partial().parse(req.body);
  const keys = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).filter((k) => k in req.body && body[k] !== undefined);
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  const { rows } = await pool.query(
    `UPDATE products SET ${keys.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ')}
     WHERE id = $1 RETURNING mrp, dealer_price`,
    [id, ...keys.map((k) => body[k])],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Product not found');
  await auditFromReq(req, { action: 'product.update', entityType: 'product', entityId: id, metadata: { fields: keys } });
  const updated = await pool.query(`${SELECT} WHERE id = $1`, [id]);
  res.json({ product: updated.rows[0] });
});

/**
 * "Remove SKU": a product that has ever been used on a QR batch or an order is financial history
 * and can only be deactivated; an unused one is deleted outright.
 */
adminProductsRouter.delete('/:id', requirePermission('products', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const used = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM qr_batches WHERE product_id = $1)
         OR EXISTS (SELECT 1 FROM factory_order_items WHERE product_id = $1) AS used`,
    [id],
  );
  if (used.rows[0].used) {
    const r = await pool.query(`UPDATE products SET active = FALSE WHERE id = $1`, [id]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Product not found');
    await auditFromReq(req, { action: 'product.deactivate', entityType: 'product', entityId: id });
    res.json({ removed: false, deactivated: true, message: 'SKU has QR batches or orders, so it was deactivated instead of deleted.' });
    return;
  }
  const r = await pool.query(`DELETE FROM products WHERE id = $1`, [id]);
  if (!r.rowCount) throw new HttpError(404, 'not_found', 'Product not found');
  await auditFromReq(req, { action: 'product.delete', entityType: 'product', entityId: id });
  res.json({ removed: true });
});
