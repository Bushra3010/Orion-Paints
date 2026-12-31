import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { requirePermission } from '../middleware/auth.js';
import { packContent, packLabel, STANDARD_UNITS } from '../services/catalog.js';

export const adminProductsRouter = Router();

export const PRODUCT_CATEGORIES = [
  'Interior Emulsion',
  'Interior Washable Emulsion',
  'Interior Luxury Emulsion',
  'Exterior Emulsion',
  'Exterior Premium Emulsion',
  'Hi-Gloss Enamel',
  'Primer',
  'Wall Putty (Powder)',
  'Cement (Powder)',
  'Waterproofing',
  'Hardware & Accessories',
  'Other',
] as const;

/** Common spellings to the stored unit: LTR → L, KG → Kg, GRAM → GM, PIECE → PCS. Anything else is kept as typed (upper case). */
const UNIT_ALIASES: Record<string, string> = {
  L: 'L', LT: 'L', LTR: 'L', LTRS: 'L', LITRE: 'L', LITER: 'L', LITRES: 'L', ML: 'ML', KG: 'Kg', KGS: 'Kg', G: 'GM', GM: 'GM', GMS: 'GM',
  GRAM: 'GM', GRAMS: 'GM', PC: 'PCS', PCS: 'PCS', PIECE: 'PCS', PIECES: 'PCS', BOX: 'BOX', BOXES: 'BOX',
};
const unitSchema = z.string().trim().min(1).max(12).regex(/^[A-Za-z][A-Za-z.]*$/, 'Letters only, e.g. KG, LTR, PCS, BOX, ROLL')
  .transform((u) => { const k = u.replace(/\./g, '').toUpperCase(); return UNIT_ALIASES[k] ?? k; });

const money = z.number().nonnegative().max(9_999_999).multipleOf(0.01);
/** MRP is optional: Orion sells on the dealer price list. 0 = not set, and it is then not shown anywhere. */
const mrpSchema = money.default(0);
const productSchema = z.object({
  sku: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9-]+$/, 'Letters, digits and hyphens only').toUpperCase(),
  name: z.string().trim().min(2).max(180),
  category: z.enum(PRODUCT_CATEGORIES),
  packSize: z.string().trim().min(1).max(40),
  unit: unitSchema,
  packVolumeLitres: z.number().positive().max(999_999),
  mrp: mrpSchema,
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

const SELECT = `SELECT id, sku, name, category, base, family_id AS "familyId", pack_size AS "packSize", unit, pack_volume_litres AS "packVolumeLitres",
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
  const { rows } = await pool.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY category, name, base NULLS FIRST, pack_volume_litres`, params);
  res.json({ products: rows, categories: PRODUCT_CATEGORIES, units: STANDARD_UNITS });
});

adminProductsRouter.post('/', requirePermission('products', 'edit'), async (req, res) => {
  const body = productSchema.parse(req.body);
  if (body.mrp > 0 && body.dealerPrice > body.mrp) throw new HttpError(400, 'validation_error', 'Dealer price cannot exceed MRP');
  const keys = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
  // A single SKU joins the product of the same name and category, or starts a new one (no bases).
  const rows = await withTransaction(async (c) => {
    const fam = await c.query(`SELECT id FROM product_families WHERE name = $1 AND category = $2 ORDER BY created_at LIMIT 1`, [body.name, body.category]);
    const familyId = fam.rows[0]?.id ?? (await c.query(
      `INSERT INTO product_families (code, name, category, color_swatch, description, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [body.sku.replace(/[-0-9]+$/, '').slice(0, 20) || body.sku.slice(0, 20), body.name, body.category, body.colorSwatch, body.description ?? null, req.admin!.id],
    )).rows[0].id;
    return (await c.query(
      `INSERT INTO products (${keys.map((k) => COLUMNS[k]).join(', ')}, family_id)
       VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
      [...keys.map((k) => body[k] ?? null), familyId],
    )).rows;
  });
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

// ── Products with bases and pack sizes ───────────────────────────────────────────────────────────────────────────
// HQ sets a product up once: category, name, whether it comes in bases (and which), and every base × pack size it is
// sold in with its own price. Each such combination is stored as one SKU row in `products`.

const variantSchema = z.object({
  base: z.string().trim().min(1).max(60).nullable().default(null),
  size: z.number().positive().max(100_000),
  unit: unitSchema,
  mrp: mrpSchema,
  dealerPrice: money,
  defaultCashValue: money.default(0),
  defaultPointsValue: z.number().int().nonnegative().max(1_000_000).default(0),
  eligibleLoyalty: z.boolean().default(true),
  active: z.boolean().default(true),
});

const familySchema = z.object({
  code: z.string().trim().min(2).max(12).regex(/^[A-Za-z0-9]+$/, 'Letters and digits only').toUpperCase(),
  name: z.string().trim().min(2).max(180),
  category: z.enum(PRODUCT_CATEGORIES),
  baseApplicable: z.boolean(),
  bases: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  colorSwatch: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#FFB703'),
  description: z.string().trim().max(2000).nullish(),
  active: z.boolean().default(true),
  variants: z.array(variantSchema).min(1, 'Add at least one pack size').max(300),
});
type FamilyInput = z.infer<typeof familySchema>;

const packKey = (base: string | null, packSize: string) => `${(base ?? '').toLowerCase()}|${packSize.replace(/\s+/g, '').toLowerCase()}`;

/** Short code for a base: initials of a multi-word name ("White Base" → WB), else its first four letters. */
function baseCode(base: string) {
  const words = base.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  return words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 5) : (words[0] ?? 'B').slice(0, 4);
}

function validateFamily(f: FamilyInput) {
  const bases = f.baseApplicable ? f.bases : [];
  const seenBase = new Set<string>();
  for (const b of bases) {
    if (seenBase.has(b.toLowerCase())) throw new HttpError(400, 'validation_error', `bases: "${b}" is listed twice`);
    seenBase.add(b.toLowerCase());
  }
  if (f.baseApplicable && !bases.length) throw new HttpError(400, 'validation_error', 'bases: Add at least one base, or set Base applicable to No');
  const seen = new Set<string>();
  for (const v of f.variants) {
    if (f.baseApplicable && (!v.base || !seenBase.has(v.base.toLowerCase()))) {
      throw new HttpError(400, 'validation_error', `variants: Every pack must belong to one of the listed bases`);
    }
    if (!f.baseApplicable && v.base) throw new HttpError(400, 'validation_error', 'variants: This product has no bases');
    const label = packLabel(v.size, v.unit);
    const k = packKey(v.base, label);
    if (seen.has(k)) throw new HttpError(400, 'validation_error', `variants: ${v.base ? `${v.base} · ` : ''}${label} is listed twice`);
    seen.add(k);
    if (v.mrp > 0 && v.dealerPrice > v.mrp) throw new HttpError(400, 'validation_error', `variants: Dealer price is above MRP for ${v.base ? `${v.base} · ` : ''}${label}`);
  }
  // Bases are stored with the spelling HQ used in the list.
  const canon = new Map(bases.map((b) => [b.toLowerCase(), b]));
  return { bases, variants: f.variants.map((v) => ({ ...v, base: v.base ? canon.get(v.base.toLowerCase())! : null, packSize: packLabel(v.size, v.unit) })) };
}

const FAMILY_SELECT = `SELECT f.id, f.code, f.name, f.category, f.base_applicable AS "baseApplicable", f.bases, f.color_swatch AS "colorSwatch",
  f.description, f.active, f.created_at AS "createdAt",
  COALESCE((SELECT json_agg(json_build_object('id', p.id, 'sku', p.sku, 'base', p.base, 'packSize', p.pack_size, 'unit', p.unit,
      'packVolume', p.pack_volume_litres, 'mrp', p.mrp, 'dealerPrice', p.dealer_price, 'defaultCashValue', p.default_cash_value,
      'defaultPointsValue', p.default_points_value, 'eligibleLoyalty', p.eligible_loyalty, 'active', p.active,
      'used', EXISTS (SELECT 1 FROM qr_batches b WHERE b.product_id = p.id) OR EXISTS (SELECT 1 FROM factory_order_items i WHERE i.product_id = p.id))
    ORDER BY array_position(f.bases, p.base), CASE WHEN p.unit IN ('L', 'ML', 'Kg', 'GM') THEN 0 ELSE 1 END, p.pack_volume_litres, p.sku)
    FROM products p WHERE p.family_id = f.id), '[]') AS variants
  FROM product_families f`;

adminProductsRouter.get('/families', requirePermission('products', 'view'), async (req, res) => {
  const q = z.object({ search: z.string().max(100).optional(), category: z.string().max(80).optional() }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(f.name ILIKE $${params.length} OR f.code ILIKE $${params.length}
                 OR EXISTS (SELECT 1 FROM products p WHERE p.family_id = f.id AND (p.sku ILIKE $${params.length} OR p.base ILIKE $${params.length})))`);
  }
  if (q.category) {
    params.push(q.category);
    where.push(`f.category = $${params.length}`);
  }
  const { rows } = await pool.query(`${FAMILY_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.category, f.name`, params);
  res.json({ families: rows, categories: PRODUCT_CATEGORIES, units: STANDARD_UNITS });
});

/**
 * Writes a product's SKUs from the submitted base × pack list. An existing SKU is matched by base and pack size and
 * keeps its code (QR batches and orders point at it); a new combination gets a generated code; a combination no
 * longer listed is deleted, or only deactivated if QR batches or orders already use it.
 */
async function syncVariants(c: PoolClient, familyId: string, f: FamilyInput, variants: ReturnType<typeof validateFamily>['variants']) {
  const existing = (await c.query(
    `SELECT p.id, p.sku, p.base, p.pack_size,
            EXISTS (SELECT 1 FROM qr_batches b WHERE b.product_id = p.id) OR EXISTS (SELECT 1 FROM factory_order_items i WHERE i.product_id = p.id) AS used
     FROM products p WHERE p.family_id = $1`,
    [familyId],
  )).rows;
  const byKey = new Map(existing.map((e) => [packKey(e.base, e.pack_size), e]));
  const taken = new Set((await c.query(`SELECT sku FROM products`)).rows.map((r) => r.sku as string));
  const kept = new Set<string>();
  const created: string[] = [];
  for (const v of variants) {
    const cols = [f.name, f.category, v.base, v.packSize, v.unit, packContent(v.size, v.unit), v.mrp, v.dealerPrice, v.defaultCashValue,
      v.defaultPointsValue, v.eligibleLoyalty, v.active && f.active, f.colorSwatch, f.description ?? null];
    const hit = byKey.get(packKey(v.base, v.packSize));
    if (hit) {
      kept.add(hit.id);
      await c.query(
        `UPDATE products SET name = $2, category = $3, base = $4, pack_size = $5, unit = $6, pack_volume_litres = $7, mrp = $8, dealer_price = $9,
           default_cash_value = $10, default_points_value = $11, eligible_loyalty = $12, active = $13, color_swatch = $14, description = $15
         WHERE id = $1`,
        [hit.id, ...cols],
      );
      continue;
    }
    const sizeCode = `${Number(v.size.toFixed(3))}`.replace('.', 'P') + v.unit.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    const stem = [f.code, v.base ? baseCode(v.base) : null, sizeCode].filter(Boolean).join('-').slice(0, 36);
    let sku = stem;
    for (let n = 2; taken.has(sku); n++) sku = `${stem}-${n}`;
    taken.add(sku);
    await c.query(
      `INSERT INTO products (sku, family_id, name, category, base, pack_size, unit, pack_volume_litres, mrp, dealer_price, default_cash_value,
         default_points_value, eligible_loyalty, active, color_swatch, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [sku, familyId, ...cols],
    );
    created.push(sku);
  }
  const removed: string[] = [];
  const deactivated: string[] = [];
  for (const e of existing) {
    if (kept.has(e.id)) continue;
    if (e.used) {
      await c.query(`UPDATE products SET active = FALSE WHERE id = $1`, [e.id]);
      deactivated.push(e.sku);
    } else {
      // Unused SKUs may still sit in a painter scheme's product list.
      await c.query(`DELETE FROM scheme_products WHERE product_id = $1`, [e.id]);
      await c.query(`DELETE FROM products WHERE id = $1`, [e.id]);
      removed.push(e.sku);
    }
  }
  return { created, removed, deactivated };
}

adminProductsRouter.post('/families', requirePermission('products', 'edit'), async (req, res) => {
  const body = familySchema.parse(req.body);
  const { bases, variants } = validateFamily(body);
  const result = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO product_families (code, name, category, base_applicable, bases, color_swatch, description, active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [body.code, body.name, body.category, body.baseApplicable, bases, body.colorSwatch, body.description ?? null, body.active, req.admin!.id],
    );
    const id: string = rows[0].id;
    const sync = await syncVariants(c, id, body, variants);
    await auditFromReq(req, { action: 'product_family.create', entityType: 'product_family', entityId: id,
      metadata: { name: body.name, bases, skus: sync.created } }, c);
    return { id, ...sync };
  });
  const { rows } = await pool.query(`${FAMILY_SELECT} WHERE f.id = $1`, [result.id]);
  res.status(201).json({ family: rows[0], created: result.created });
});

adminProductsRouter.put('/families/:id', requirePermission('products', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = familySchema.parse(req.body);
  const { bases, variants } = validateFamily(body);
  const result = await withTransaction(async (c) => {
    const r = await c.query(
      `UPDATE product_families SET code = $2, name = $3, category = $4, base_applicable = $5, bases = $6, color_swatch = $7, description = $8,
         active = $9, updated_at = NOW() WHERE id = $1`,
      [id, body.code, body.name, body.category, body.baseApplicable, bases, body.colorSwatch, body.description ?? null, body.active],
    );
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Product not found');
    const sync = await syncVariants(c, id, body, variants);
    await auditFromReq(req, { action: 'product_family.update', entityType: 'product_family', entityId: id,
      metadata: { name: body.name, bases, ...sync } }, c);
    return sync;
  });
  const { rows } = await pool.query(`${FAMILY_SELECT} WHERE f.id = $1`, [id]);
  res.json({ family: rows[0], ...result });
});

/** Activate / deactivate a whole product (all its SKUs follow). */
adminProductsRouter.patch('/families/:id/status', requirePermission('products', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  await withTransaction(async (c) => {
    const r = await c.query(`UPDATE product_families SET active = $2, updated_at = NOW() WHERE id = $1`, [id, active]);
    if (!r.rowCount) throw new HttpError(404, 'not_found', 'Product not found');
    await c.query(`UPDATE products SET active = $2 WHERE family_id = $1`, [id, active]);
    await auditFromReq(req, { action: active ? 'product_family.activate' : 'product_family.deactivate', entityType: 'product_family', entityId: id }, c);
  });
  const { rows } = await pool.query(`${FAMILY_SELECT} WHERE f.id = $1`, [id]);
  res.json({ family: rows[0] });
});

/** Removes a product: unused SKUs are deleted; any SKU with QR batches or orders keeps the product, deactivated. */
adminProductsRouter.delete('/families/:id', requirePermission('products', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const out = await withTransaction(async (c) => {
    const f = await c.query(`SELECT id FROM product_families WHERE id = $1 FOR UPDATE`, [id]);
    if (!f.rows[0]) throw new HttpError(404, 'not_found', 'Product not found');
    const skus = (await c.query(
      `SELECT p.id, EXISTS (SELECT 1 FROM qr_batches b WHERE b.product_id = p.id) OR EXISTS (SELECT 1 FROM factory_order_items i WHERE i.product_id = p.id) AS used
       FROM products p WHERE p.family_id = $1`,
      [id],
    )).rows;
    const unused = skus.filter((s) => !s.used).map((s) => s.id);
    await c.query(`DELETE FROM scheme_products WHERE product_id = ANY($1::uuid[])`, [unused]);
    await c.query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [unused]);
    if (skus.some((s) => s.used)) {
      await c.query(`UPDATE products SET active = FALSE WHERE family_id = $1`, [id]);
      await c.query(`UPDATE product_families SET active = FALSE, updated_at = NOW() WHERE id = $1`, [id]);
      await auditFromReq(req, { action: 'product_family.deactivate', entityType: 'product_family', entityId: id }, c);
      return { removed: false, deactivated: true, message: 'Some packs have QR batches or orders, so the product was deactivated instead of deleted.' };
    }
    await c.query(`DELETE FROM product_families WHERE id = $1`, [id]);
    await auditFromReq(req, { action: 'product_family.delete', entityType: 'product_family', entityId: id }, c);
    return { removed: true };
  });
  res.json(out);
});
