import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { IMAGE_TYPES, PUBLIC_IMAGE_RE, readStored } from '../lib/storage.js';
import { LS_PRODUCT_SELECT } from '../services/lifeStore.js';

/** Public Life Store catalogue (PRD §7.4 `GET /api/v1/life-store/products`): only live items, no admin fields. */
export const lifeStoreRouter = Router();

const LIVE = `WHERE active AND archived_at IS NULL`;

lifeStoreRouter.get('/products', async (req, res) => {
  const q = z.object({
    category: z.enum(config.lifeStore.categories).optional(),
    search: z.string().trim().max(80).optional(),
  }).parse(req.query);
  const params: unknown[] = [];
  let where = LIVE;
  if (q.category) {
    params.push(q.category);
    where += ` AND category = $${params.length}`;
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where += ` AND (name ILIKE $${params.length} OR description ILIKE $${params.length} OR tag ILIKE $${params.length})`;
  }
  const { rows } = await pool.query(`${LS_PRODUCT_SELECT} ${where} ORDER BY (stock > 0) DESC, points_price`, params);
  res.json({ products: rows.map(publicView), categories: config.lifeStore.categories });
});

lifeStoreRouter.get('/products/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`${LS_PRODUCT_SELECT} ${LIVE} AND id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Item not found');
  res.json({ product: publicView(rows[0]) });
});

lifeStoreRouter.get('/images/:file', async (req, res) => {
  const file = req.params.file;
  if (!PUBLIC_IMAGE_RE.test(file)) throw new HttpError(404, 'not_found', 'Image not found');
  const data = await readStored(`public/life-store/${file}`);
  res.setHeader('Content-Type', IMAGE_TYPES[file.slice(file.lastIndexOf('.'))]);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // file names are random and never reused
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.send(data);
});

function publicView(p: Record<string, unknown>) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    pointsPrice: p.pointsPrice,
    stock: p.stock,
    inStock: (p.stock as number) > 0,
    tag: p.tag,
    imageUrl: p.imageUrl,
    description: p.description,
    specifications: p.specifications,
    rating: p.rating,
  };
}
