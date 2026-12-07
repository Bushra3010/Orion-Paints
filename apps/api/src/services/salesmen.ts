import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { HttpError } from '../lib/errors.js';

type Db = Pick<PoolClient, 'query'>;

/** The staff department that marks a person as a field salesman (restricted to their mapped dealers). */
export const SALESMAN_DEPARTMENT = 'Salesman';

/** Normalised district name used for matching: trimmed, single spaces, lower case. Mirrors DISTRICT_KEY_SQL. */
export const districtKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
export const districtLabel = (s: string) => s.trim().replace(/\s+/g, ' ');
/** SQL twin of districtKey() (matches the expression index on dealers). */
export const districtKeySql = (expr: string) => `lower(btrim(regexp_replace(${expr}, '\\s+', ' ', 'g')))`;

/**
 * Re-points dealers at the salesman who covers their district. Dealers whose salesman was picked by hand
 * (salesman_override) are left alone. Limit to some dealers with `dealerIds`.
 */
export async function remapDealers(db: Db, dealerIds?: string[]) {
  await db.query(
    `UPDATE dealers d SET salesman_id = m.user_id
     FROM (SELECT d2.id, sd.user_id FROM dealers d2
           LEFT JOIN salesman_districts sd ON sd.district_key = ${districtKeySql('d2.district')}) m
     WHERE m.id = d.id AND NOT d.salesman_override AND d.salesman_id IS DISTINCT FROM m.user_id
       AND ($1::uuid[] IS NULL OR d.id = ANY($1::uuid[]))`,
    [dealerIds ?? null],
  );
}

/** Districts already held by other salesmen (a district belongs to at most one salesman). */
export async function districtConflicts(db: Db, districts: string[], exceptUserId: string | null) {
  const keys = [...new Set(districts.map(districtKey))];
  if (!keys.length) return [];
  const { rows } = await db.query(
    `SELECT sd.district, u.id AS "salesmanId", u.name AS "salesmanName"
     FROM salesman_districts sd JOIN internal_users u ON u.id = sd.user_id
     WHERE sd.district_key = ANY($1::text[]) AND sd.user_id IS DISTINCT FROM $2::uuid ORDER BY sd.district`,
    [keys, exceptUserId],
  );
  return rows as { district: string; salesmanId: string; salesmanName: string }[];
}

function conflictError(c: { district: string; salesmanName: string }[]) {
  const list = c.map((x) => `${x.district} (${x.salesmanName})`).join(', ');
  return new HttpError(409, 'district_taken', `Already assigned to another salesman: ${list}`, { conflicts: c });
}

/** Replaces a salesman's districts and re-maps every affected dealer. 409 if another salesman holds one of them. */
export async function setSalesmanDistricts(db: Db, userId: string, districts: string[]) {
  const unique = new Map<string, string>();
  for (const d of districts) if (districtLabel(d)) unique.set(districtKey(d), districtLabel(d));
  const clash = await districtConflicts(db, [...unique.values()], userId);
  if (clash.length) throw conflictError(clash);
  await db.query(`DELETE FROM salesman_districts WHERE user_id = $1`, [userId]);
  if (unique.size) {
    try {
      await db.query(
        `INSERT INTO salesman_districts (district_key, district, user_id) SELECT k, d, $3 FROM unnest($1::text[], $2::text[]) AS t(k, d)`,
        [[...unique.keys()], [...unique.values()], userId],
      );
    } catch (e) {
      // Another admin assigned the same district at the same moment.
      if ((e as { code?: string }).code === '23505') throw conflictError(await districtConflicts(pool, [...unique.values()], userId));
      throw e;
    }
  }
  await remapDealers(db);
}

/** The salesman who covers a district, if any. */
export async function salesmanForDistrict(db: Db, district: string | null | undefined): Promise<string | null> {
  if (!district) return null;
  const { rows } = await db.query(`SELECT user_id FROM salesman_districts WHERE district_key = $1`, [districtKey(district)]);
  return rows[0]?.user_id ?? null;
}

/**
 * Sets one dealer's salesman after a create/update. `choice`:
 * undefined = keep the current mode (re-map from the district unless overridden), 'auto' = follow the district,
 * a staff id / null = pick by hand (an override, unless it equals the district's salesman anyway).
 */
export async function assignDealerSalesman(db: Db, dealerId: string, choice: string | null | undefined) {
  if (choice === undefined) return remapDealers(db, [dealerId]);
  const { rows } = await db.query(`SELECT district, salesman_id FROM dealers WHERE id = $1`, [dealerId]);
  const auto = await salesmanForDistrict(db, rows[0]?.district);
  // Keeping the current (even if since disabled) salesman is always allowed; a new pick must be an active salesman.
  if (choice !== 'auto' && choice !== null && choice !== rows[0]?.salesman_id) {
    const s = await db.query(`SELECT 1 FROM internal_users WHERE id = $1 AND department = $2 AND status = 'active'`, [choice, SALESMAN_DEPARTMENT]);
    if (!s.rows[0]) throw new HttpError(400, 'validation_error', 'salesmanId: Choose an active salesman');
  }
  const manual = choice !== 'auto' && choice !== auto;
  await db.query(`UPDATE dealers SET salesman_id = $2, salesman_override = $3 WHERE id = $1`, [dealerId, manual ? choice : auto, manual]);
}

/** Active salesmen with their districts (dealer form, dealer filter). */
export async function salesmenWithDistricts(db: Db = pool) {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.status,
            COALESCE(array_agg(sd.district ORDER BY sd.district) FILTER (WHERE sd.district IS NOT NULL), '{}') AS districts
     FROM internal_users u LEFT JOIN salesman_districts sd ON sd.user_id = u.id
     WHERE u.department = $1 GROUP BY u.id ORDER BY u.status, u.name`,
    [SALESMAN_DEPARTMENT],
  );
  return rows as { id: string; name: string; status: string; districts: string[] }[];
}
