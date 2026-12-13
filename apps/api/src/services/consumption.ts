import { config } from '../config.js';
import { pool } from '../db.js';
import { addMonths, fyStart } from '../lib/periods.js';

/**
 * "Maal Khapat": paint moved per dealer.
 * - Purchased (sell-in): factory order lines that were dispatched or delivered, by order month.
 * - Scanned (painter offtake): valid counter scans, by scan month.
 * Volumes are kept per unit: litres for L products, kilograms for Kg products (putty) — never summed together.
 */
export interface Volume { litres: number; kg: number }
export interface SkuRow { productId: string; unit: string; volume: number; packs: number; turnover: number }

export type Timeframe = 'monthly' | 'yearly';
export const periodFor = (month: string, timeframe: Timeframe) =>
  timeframe === 'monthly' ? { start: month, end: month } : { start: fyStart(month), end: month };

export async function purchasedBySku(start: string, end: string, dealerId?: string): Promise<Map<string, SkuRow[]>> {
  const { rows } = await pool.query(
    `SELECT fo.dealer_id, p.id AS product_id, p.unit,
            SUM(i.quantity * p.pack_volume_litres)::float AS volume,
            SUM(i.quantity)::int AS packs,
            SUM(i.quantity * i.unit_price)::float AS turnover
     FROM factory_orders fo
     JOIN factory_order_items i ON i.order_id = fo.id
     JOIN products p ON p.id = i.product_id
     WHERE fo.status IN ('dispatched', 'delivered')
       AND to_char(fo.created_at AT TIME ZONE $1, 'YYYY-MM') BETWEEN $2 AND $3
       AND ($4::uuid IS NULL OR fo.dealer_id = $4)
     GROUP BY fo.dealer_id, p.id, p.unit`,
    [config.timezone, start, end, dealerId ?? null],
  );
  return groupByDealer(rows);
}

export async function scannedBySku(start: string, end: string, dealerId?: string): Promise<Map<string, SkuRow[]>> {
  const { rows } = await pool.query(
    `SELECT s.dealer_id, p.id AS product_id, p.unit,
            SUM(p.pack_volume_litres)::float AS volume,
            COUNT(*)::int AS packs,
            SUM(s.cash_paid)::float AS turnover
     FROM qr_scans s
     JOIN qr_codes qc ON qc.id = s.qr_code_id
     JOIN products p ON p.id = qc.product_id
     WHERE s.status = 'valid'
       AND to_char(s.scanned_at AT TIME ZONE $1, 'YYYY-MM') BETWEEN $2 AND $3
       AND ($4::uuid IS NULL OR s.dealer_id = $4)
     GROUP BY s.dealer_id, p.id, p.unit`,
    [config.timezone, start, end, dealerId ?? null],
  );
  return groupByDealer(rows);
}

function groupByDealer(rows: { dealer_id: string; product_id: string; unit: string; volume: number; packs: number; turnover: number }[]) {
  const m = new Map<string, SkuRow[]>();
  for (const r of rows) {
    const list = m.get(r.dealer_id) ?? [];
    list.push({ productId: r.product_id, unit: r.unit, volume: r.volume, packs: r.packs, turnover: r.turnover });
    m.set(r.dealer_id, list);
  }
  return m;
}

export function totals(rows: SkuRow[] = []): Volume & { turnover: number; packs: number } {
  const t = { litres: 0, kg: 0, turnover: 0, packs: 0 };
  for (const r of rows) {
    if (r.unit === 'Kg' || r.unit === 'GM') t.kg += r.volume;
    else if (r.unit === 'L' || r.unit === 'ML') t.litres += r.volume;
    t.turnover += r.turnover;
    t.packs += r.packs;
  }
  t.turnover = Math.round(t.turnover * 100) / 100;
  return t;
}

export interface ProductGap {
  productId: string;
  sku: string;
  name: string;
  category: string;
  regionAdoptionPct: number;
  regionBuyers: number;
  regionDealers: number;
  regionVolume: number;
  unit: string;
}

/**
 * Product gaps for every active dealer: active loyalty SKUs that at least `productGapMinAdoption`
 * of the *other* active dealers in the same region bought in the trailing 12 months, but this dealer did not.
 */
export async function productGaps(month: string): Promise<Map<string, ProductGap[]>> {
  const start = addMonths(month, -11);
  const [dealers, products, bought] = await Promise.all([
    pool.query(`SELECT id, region FROM dealers WHERE status = 'active'`),
    pool.query(`SELECT id, sku, name, category, unit FROM products WHERE active`),
    purchasedBySku(start, month),
  ]);
  const byRegion = new Map<string, string[]>();
  for (const d of dealers.rows) byRegion.set(d.region, [...(byRegion.get(d.region) ?? []), d.id]);

  const result = new Map<string, ProductGap[]>();
  for (const d of dealers.rows) {
    const others = (byRegion.get(d.region) ?? []).filter((id) => id !== d.id);
    const mine = new Set((bought.get(d.id) ?? []).map((r) => r.productId));
    const gaps: ProductGap[] = [];
    if (others.length) {
      for (const p of products.rows) {
        if (mine.has(p.id)) continue;
        let buyers = 0;
        let volume = 0;
        for (const o of others) {
          const row = (bought.get(o) ?? []).find((r) => r.productId === p.id);
          if (row) {
            buyers++;
            volume += row.volume;
          }
        }
        const adoption = buyers / others.length;
        if (buyers > 0 && adoption >= config.productGapMinAdoption) {
          gaps.push({ productId: p.id, sku: p.sku, name: p.name, category: p.category, unit: p.unit,
            regionAdoptionPct: Math.round(adoption * 100), regionBuyers: buyers, regionDealers: others.length, regionVolume: volume });
        }
      }
    }
    gaps.sort((a, b) => b.regionAdoptionPct - a.regionAdoptionPct || b.regionVolume - a.regionVolume);
    result.set(d.id, gaps);
  }
  return result;
}
