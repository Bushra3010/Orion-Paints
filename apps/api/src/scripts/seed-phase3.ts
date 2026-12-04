/**
 * Phase 3 demo data (local development only): the Orion Life Store catalogue, KYC documents for the
 * verified demo painters, a few Life Store orders and Kawach applications in every state, all made
 * through the real services so balances, stock and statements stay consistent.
 * Run after `npm run seed` (and ideally `seed:demo`). Safe to re-run.
 */
import { config } from '../config.js';
import { pool } from '../db.js';
import { saveFile } from '../lib/storage.js';
import { applyKawach, forwardToInsurer, issuePolicy } from '../services/kawach.js';
import { checkout, updateRewardOrder } from '../services/lifeStore.js';

if (config.isProd) throw new Error('Refusing to seed demo data in production');

const spec = (o: Record<string, string>) => JSON.stringify(Object.entries(o).map(([label, value]) => ({ label, value })));
// [name, category, points, stock, tag, rating, description, specs]
const CATALOG: [string, string, number, number, string | null, number, string, Record<string, string>][] = [
  ['ProFinish 9" Roller Kit', 'Tools & Equipment', 450, 40, 'Bestseller', 4.7, 'Microfibre roller, extension pole and tray for smooth emulsion finishes.', { 'Roller width': '9 inch', 'Pole': '1.2 m telescopic', 'In the box': 'Roller, 2 sleeves, tray' }],
  ['Painter Brush Set (5 pcs)', 'Tools & Equipment', 300, 60, null, 4.5, 'Synthetic bristle brushes for enamel, edges and trims.', { Sizes: '1, 1.5, 2, 3, 4 inch', Bristle: 'Synthetic' }],
  ['Cordless Drill Driver 12V', 'Tools & Equipment', 2800, 12, 'Premium', 4.6, 'Two-speed drill with two batteries for fixing and mixing jobs.', { Battery: '2 × 12V Li-ion', Chuck: '10 mm', Warranty: '1 year' }],
  ['Paint Mixer Paddle', 'Tools & Equipment', 220, 0, null, 4.2, 'Drill-mounted mixer for 20 L buckets.', { Length: '60 cm', Fits: 'Any drill with 8 mm chuck' }],
  ['Safety Helmet with Visor', 'Safety Gear', 350, 50, 'New', 4.4, 'ISI-marked helmet with flip-up visor for scaffold work.', { Standard: 'IS 2925', Adjustable: 'Ratchet 52–62 cm' }],
  ['Full-Body Safety Harness', 'Safety Gear', 1200, 20, 'Recommended', 4.8, 'Double-lanyard harness for work at height.', { Standard: 'IS 3521', Lanyard: '1.8 m with shock absorber' }],
  ['Respirator Mask + Filters', 'Safety Gear', 400, 35, null, 4.3, 'Half-face mask with replaceable cartridges for spray work.', { Filters: '2 pairs', Rating: 'P2 / organic vapour' }],
  ['Mixer Grinder 750W', 'Home Appliances', 3200, 8, 'Family favourite', 4.5, 'Three jars, 750 W motor, 2-year warranty.', { Power: '750 W', Jars: '3', Warranty: '2 years' }],
  ['Ceiling Fan 1200 mm', 'Home Appliances', 2600, 10, null, 4.4, 'Energy-efficient BLDC fan with remote.', { Sweep: '1200 mm', Power: '28 W BLDC', Remote: 'Included' }],
  ['Stainless Steel Dinner Set (24 pcs)', 'Kitchen & Dining', 1500, 15, null, 4.6, 'Six-person dinner set in food-grade steel.', { Pieces: '24', Material: '304 stainless steel' }],
  ['Insulated Lunch Box', 'Kitchen & Dining', 380, 45, 'Bestseller', 4.5, 'Three-tier steel lunch box with insulated bag.', { Containers: '3 × 300 ml', Bag: 'Insulated, washable' }],
  ['Bluetooth Neckband', 'Lifestyle & Electronics', 900, 25, null, 4.1, '20-hour battery neckband with mic for calls on site.', { Battery: '20 hours', 'Water resistance': 'IPX5' }],
  ['Smartphone 64 GB', 'Lifestyle & Electronics', 9500, 4, 'Top reward', 4.3, 'Dual-SIM 4G phone with 5000 mAh battery.', { Storage: '64 GB', Battery: '5000 mAh', Warranty: '1 year' }],
];

let items = 0;
for (const [name, category, points, stock, tag, rating, description, specs] of CATALOG) {
  const r = await pool.query(
    `INSERT INTO life_store_products (name, category, points_price, stock, tag, rating, description, specifications)
     SELECT $1::varchar,$2,$3,$4,$5,$6,$7,$8::jsonb WHERE NOT EXISTS (SELECT 1 FROM life_store_products WHERE name = $1::varchar)`,
    [name, category, points, stock, tag, rating, description, spec(specs)],
  );
  items += r.rowCount ?? 0;
}

// The Phase 2 demo seed wrote scans in random date order, so statement running balances jumped around.
// Re-derive balance_after in date order, only for painters whose history adds up to their balance.
await pool.query(
  `WITH ok AS (SELECT p.id FROM painters p JOIN wallet_transactions w ON w.painter_id = p.id
               GROUP BY p.id, p.reward_points HAVING SUM(w.points_delta) = p.reward_points),
        run AS (SELECT w.id, SUM(w.points_delta) OVER (PARTITION BY w.painter_id ORDER BY w.created_at, w.id) AS bal
                FROM wallet_transactions w JOIN ok ON ok.id = w.painter_id)
   UPDATE wallet_transactions w SET balance_after = run.bal FROM run WHERE run.id = w.id AND w.balance_after <> run.bal`,
);

// KYC documents for the verified demo painters (the Kawach desk needs them).
await pool.query(
  `UPDATE painters SET kyc_doc_type = 'Aadhaar', kyc_doc_number = '5' || lpad((abs(hashtext(phone)) % 100000000000)::text, 11, '0'),
     kyc_verified_at = COALESCE(kyc_verified_at, NOW())
   WHERE kyc_status = 'verified' AND kyc_doc_number IS NULL`,
);
await pool.query(
  `UPDATE painters SET address = COALESCE(address, 'Near ' || city || ' bus stand, ' || city), pincode = COALESCE(pincode, '302016'),
     nominee_name = COALESCE(nominee_name, 'Family Member'), nominee_relation = COALESCE(nominee_relation, 'Spouse'),
     nominee_phone = COALESCE(nominee_phone, '9810000000')
   WHERE status = 'active'`,
);

const already = await pool.query(`SELECT 1 FROM reward_orders LIMIT 1`);
if (already.rows[0]) {
  console.log(`Life Store catalogue: ${items} new items. Orders/Kawach demo already present — skipped.`);
  await pool.end();
  process.exit(0);
}

const admin = (await pool.query(`SELECT id FROM internal_users WHERE status = 'active' ORDER BY created_at LIMIT 1`)).rows[0]?.id;
if (!admin) throw new Error('Run `npm run seed` first');
const painters = (await pool.query(
  `SELECT id, name, phone, city FROM painters WHERE status = 'active' AND kyc_status = 'verified' ORDER BY reward_points DESC, phone LIMIT 8`,
)).rows;
const catalog = Object.fromEntries((await pool.query(`SELECT id, name FROM life_store_products`)).rows.map((r) => [r.name, r.id]));

function demoPdf(title: string, lines: string[]): Buffer {
  const text = [title, ...lines].map((l, i) => `BT /F1 ${i ? 11 : 16} Tf 56 ${780 - i * 22} Td (${l.replace(/[()\\]/g, '')}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const ship = (p: { name: string; phone: string; city: string }) => ({
  recipientName: p.name, recipientPhone: p.phone, shippingAddress: `Near ${p.city} bus stand, ${p.city}`, pincode: '302016',
});
let orders = 0;
let policies = 0;
const tryDo = async (f: () => Promise<unknown>) => { try { await f(); return true; } catch { return false; } };

// Life Store orders in each fulfilment state.
const plan: [number, string, string[]][] = [
  [0, 'delivered', ['ProFinish 9" Roller Kit', 'Insulated Lunch Box']],
  [1, 'dispatched', ['Safety Helmet with Visor']],
  [2, 'processing', ['Painter Brush Set (5 pcs)']],
  [3, 'confirmed', ['Respirator Mask + Filters']],
  [4, 'confirmed', ['Insulated Lunch Box']],
];
for (const [i, status, names] of plan) {
  const p = painters[i];
  if (!p) continue;
  await tryDo(async () => {
    const o = await checkout(p.id, { items: names.map((n) => ({ productId: catalog[n], quantity: 1 })), ...ship(p) });
    orders++;
    if (status !== 'confirmed') await updateRewardOrder(o.id, { status: 'processing' }, admin);
    if (status === 'dispatched' || status === 'delivered') {
      await updateRewardOrder(o.id, { status: 'dispatched', carrier: 'Delhivery', trackingNumber: `DLV${String(4400120 + i * 37)}` }, admin);
    }
    if (status === 'delivered') await updateRewardOrder(o.id, { status: 'delivered' }, admin);
  });
}

// Kawach: one active with PDF, one with the insurer, two waiting to be forwarded.
const nominee = (p: { name: string }) => ({ name: `${p.name.split(' ')[0]}'s spouse`, relation: 'Spouse', phone: '9810000000' });
for (const [i, stage] of [[0, 'active'], [5, 'submitted_to_insurer'], [6, 'pending_submission'], [7, 'pending_submission']] as const) {
  const p = painters[i];
  if (!p) continue;
  await tryDo(async () => {
    const first = p.name.split(' ')[0];
    const k = await applyKawach(p.id, nominee(p), [
      { name: `${first}'s spouse`, relation: 'spouse', dob: '1990-05-14' },
      { name: `${first}'s son`, relation: 'son', dob: '2014-08-02' },
    ]);
    policies++;
    if (stage === 'pending_submission') return;
    await forwardToInsurer([k.id], admin);
    if (stage === 'active') {
      const member = `OSK-DEMO-${String(1001 + i)}`;
      const policy = `OSK/2026/DEMO/${String(1001 + i)}`;
      const pdf = demoPdf('Orion Suraksha Kawach - Policy Schedule (DEMO)', [
        `Policy number: ${policy}`, `Card member ID: ${member}`, `Insured: ${p.name} (${p.phone})`,
        'Group Health Insurance (GHI) - family floater: painter, spouse and children', 'Sum insured: Rs 5,00,000 (family floater)', 'Claim helpline: 1800-102-ORION', 'Demo document generated for local development.',
      ]);
      const key = await saveFile('kawach', '.pdf', pdf);
      await issuePolicy(k.id, { cardMemberId: member, policyNumber: policy, document: { key, name: `${member}.pdf`, size: pdf.length } }, admin);
    }
  });
}

console.log(`Phase 3 demo: ${items} Life Store items, ${orders} reward orders, ${policies} Kawach applications.`);
console.log(`Painters with demo Kawach/orders: ${painters.slice(0, 8).map((p) => p.phone).join(', ')}`);
await pool.end();
