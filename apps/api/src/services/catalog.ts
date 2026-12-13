import type { Queryable } from '../db.js';

/**
 * Pack units. L / ML are liquid volume and Kg / GM weight (ML and GM packs are stored in litres / kg, e.g. 900 ML =
 * 0.9, 500 GM = 0.5, so totals add up); PCS, BOX and any other unit HQ types in count pieces per pack.
 */
export const STANDARD_UNITS = ['L', 'ML', 'Kg', 'GM', 'PCS', 'BOX'] as const;
export const LITRE_UNITS = ['L', 'ML'];
export const KG_UNITS = ['Kg', 'GM'];
/** SQL lists for `unit IN ...`. */
export const LITRE_UNITS_SQL = `('L', 'ML')`;
export const KG_UNITS_SQL = `('Kg', 'GM')`;

/** Litres or kilograms in one pack of `size` `unit`, or the piece count for other units. */
export function packContent(size: number, unit: string): number {
  if (unit === 'ML' || unit === 'GM') return Math.round((size / 1000) * 1e6) / 1e6;
  return size;
}

/** "20 L", "900 ML", "1 PCS". */
export const packLabel = (size: number, unit: string) => `${Number(size.toFixed(3))} ${unit}`;

/** Whether a unit adds to the litre or kilogram totals. */
export const unitMeasure = (unit: string): 'litres' | 'kg' | 'pieces' =>
  LITRE_UNITS.includes(unit) ? 'litres' : KG_UNITS.includes(unit) ? 'kg' : 'pieces';

export interface CatalogVariant {
  id: string; sku: string; base: string | null; packSize: string; unit: string; packVolume: number; mrp: number; dealerPrice: number;
}
export interface CatalogFamily {
  id: string; code: string; name: string; category: string; baseApplicable: boolean; bases: string[]; colorSwatch: string;
  description: string | null; variants: CatalogVariant[];
}

/**
 * The ordering catalogue: active products with their active SKUs, packs smallest-first. Bases follow the order HQ
 * set; a product with no active SKU is left out, as is a base with no active pack.
 */
export async function orderCatalog(q: Queryable): Promise<CatalogFamily[]> {
  const { rows } = await q.query(
    `SELECT f.id, f.code, f.name, f.category, f.base_applicable AS "baseApplicable", f.bases, f.color_swatch AS "colorSwatch", f.description,
            json_agg(json_build_object('id', p.id, 'sku', p.sku, 'base', p.base, 'packSize', p.pack_size, 'unit', p.unit,
                                       'packVolume', p.pack_volume_litres, 'mrp', p.mrp, 'dealerPrice', p.dealer_price)
                     ORDER BY array_position(f.bases, p.base), CASE WHEN p.unit IN ('PCS', 'BOX') THEN 1 ELSE 0 END, p.pack_volume_litres, p.sku) AS variants
     FROM product_families f JOIN products p ON p.family_id = f.id AND p.active
     WHERE f.active GROUP BY f.id ORDER BY f.category, f.name`,
  );
  return rows.map((f) => {
    const variants = (f.variants as CatalogVariant[]).map((v) => ({ ...v, mrp: Number(v.mrp), dealerPrice: Number(v.dealerPrice), packVolume: Number(v.packVolume) }));
    // A product marked "with bases" whose SKUs have no base (legacy data) is shown without the base step.
    const bases = f.baseApplicable ? (f.bases as string[]).filter((b) => variants.some((v) => v.base === b)) : [];
    return { ...f, baseApplicable: bases.length > 0, bases, variants: bases.length ? variants.filter((v) => v.base && bases.includes(v.base)) : variants };
  });
}
