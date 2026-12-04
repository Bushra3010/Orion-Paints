/**
 * Demo Painter Schemes & Offers (local development only): a Goa trip for 500 L this quarter (approved by the demo
 * dealer Shree Balaji Paints & Hardware, with two of its painters joined), a premium tool kit for 1,500 points this
 * month (awaiting that dealer's decision), a regional gift scheme, and one draft.
 * Run after `npm run seed` (and ideally `seed:demo`). Safe to re-run: existing schemes are matched by title.
 */
import { config } from '../config.js';
import { pool } from '../db.js';
import { syncDealerApprovals } from '../services/schemes.js';

if (config.isProd) throw new Error('Refusing to seed demo data in production');

const TZ = config.timezone;
const TODAY = `(NOW() AT TIME ZONE '${TZ}')::date`;
const Q_START = `date_trunc('quarter', ${TODAY})::date`;
const Q_END = `(date_trunc('quarter', ${TODAY}) + interval '3 months' - interval '1 day')::date`;
const M_START = `date_trunc('month', ${TODAY})::date`;
const M_END = `(date_trunc('month', ${TODAY}) + interval '1 month' - interval '1 day')::date`;

const admin = (await pool.query(`SELECT id FROM internal_users WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id;
const dealer = (await pool.query(`SELECT id FROM dealers WHERE phone = '9000000001'`)).rows[0]?.id;
if (!admin || !dealer) throw new Error('Run `npm run seed` first');

interface Demo {
  title: string; description: string; rewardType: string; rewardDescription: string; metric: 'litres' | 'points'; target: number;
  regions: string[] | null; minKyc: boolean; start: string; end: string; status: 'draft' | 'published';
}
const DEMOS: Demo[] = [
  {
    title: 'Goa Trip for Top Painters',
    description: 'Paint more, travel more! Painters who use 500 litres of Orion paint this quarter win a 3-night, 4-day trip to Goa with travel, hotel and meals covered by Orion Paints.',
    rewardType: 'trip', rewardDescription: '3N/4D Goa trip for one — train/flight, beach resort stay and meals',
    metric: 'litres', target: 500, regions: null, minKyc: false, start: Q_START, end: Q_END, status: 'published',
  },
  {
    title: 'Premium Tool Kit Bonanza',
    description: 'Earn 1,500 reward points from Orion coupon scans this month and take home a professional painter\'s tool kit.',
    rewardType: 'tools', rewardDescription: 'Pro tool kit: 9" roller set, 5 brushes, extension pole, putty blades and mixer paddle',
    metric: 'points', target: 1500, regions: null, minKyc: true, start: M_START, end: M_END, status: 'published',
  },
  {
    title: 'Festive Smart TV Offer',
    description: 'For painters in the North and West: reach 300 litres in the festive window and win a 32-inch smart TV for your home.',
    rewardType: 'gift', rewardDescription: '32" HD smart LED TV with wall mount',
    metric: 'litres', target: 300, regions: ['North', 'West'], minKyc: true, start: M_START, end: Q_END, status: 'published',
  },
  {
    title: 'Monsoon Waterproofing Challenge',
    description: 'Draft for next season: bonus gift for waterproofing volume.',
    rewardType: 'other', rewardDescription: 'Rain gear set and ₹2,000 gift voucher',
    metric: 'litres', target: 200, regions: ['South', 'East'], minKyc: false, start: `(${Q_END} + 1)`, end: `(${Q_END} + 60)`, status: 'draft',
  },
];

const ids: Record<string, string> = {};
let created = 0;
for (const d of DEMOS) {
  const r = await pool.query(
    `INSERT INTO schemes (title, description, reward_type, reward_description, target_metric, target_value, eligible_regions,
                          min_kyc_verified, start_date, end_date, status, published_at, created_by, updated_by)
     SELECT $1::varchar, $2::text, $3::varchar, $4::varchar, $5::varchar, $6::numeric, $7::text[], $8::boolean, ${d.start}, ${d.end}, $9::varchar,
            CASE WHEN $9::varchar = 'published' THEN NOW() END, $10::uuid, $10::uuid
     WHERE NOT EXISTS (SELECT 1 FROM schemes WHERE title = $1::varchar)`,
    [d.title, d.description, d.rewardType, d.rewardDescription, d.metric, d.target, d.regions, d.minKyc, d.status, admin],
  );
  created += r.rowCount ?? 0;
  ids[d.title] = (await pool.query(`SELECT id FROM schemes WHERE title = $1`, [d.title])).rows[0].id;
}

// Every eligible active dealer gets its pending approval, exactly as publishing does.
await syncDealerApprovals();

// The demo dealer approved the Goa trip and has not decided on the tool kit yet.
const goa = ids['Goa Trip for Top Painters'];
await pool.query(
  `UPDATE scheme_dealer_approvals SET status = 'approved', note = 'Great scheme — will promote it at the counter.', decided_at = NOW() - interval '2 days'
   WHERE scheme_id = $1 AND dealer_id = $2 AND decided_at IS NULL`,
  [goa, dealer],
);
// A couple of other dealers decided too, so HQ's approval stats have some variety.
await pool.query(
  `UPDATE scheme_dealer_approvals a SET status = CASE WHEN x.rn % 3 = 0 THEN 'declined' ELSE 'approved' END,
     note = CASE WHEN x.rn % 3 = 0 THEN 'Painters here are busy with a local contractor scheme.' END, decided_at = NOW() - interval '1 day'
   FROM (SELECT scheme_id, dealer_id, row_number() OVER (ORDER BY dealer_id) AS rn FROM scheme_dealer_approvals
         WHERE scheme_id = $1 AND dealer_id <> $2 AND decided_at IS NULL) x
   WHERE a.scheme_id = x.scheme_id AND a.dealer_id = x.dealer_id AND x.rn <= 4`,
  [goa, dealer],
);

// Two of the demo dealer's painters joined the Goa trip.
const joined = await pool.query(
  `INSERT INTO scheme_participants (scheme_id, painter_id, joined_at)
   SELECT $1::uuid, p.id, NOW() - interval '1 day' FROM painters p
   WHERE p.mapped_dealer_id = $2 AND p.status = 'active'
     AND p.id IN (SELECT id FROM painters WHERE mapped_dealer_id = $2 AND status = 'active' ORDER BY phone LIMIT 2)
   ON CONFLICT DO NOTHING`,
  [goa, dealer],
);

console.log(`Painter schemes: ${created} new schemes, ${joined.rowCount ?? 0} new participants. Demo dealer 9000000001: Goa trip approved, tool kit pending.`);
await pool.end();
