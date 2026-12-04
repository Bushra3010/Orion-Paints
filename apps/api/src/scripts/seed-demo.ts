/**
 * Demo history for Phase 2 screens (local development only): more dealers across regions, 12 months of
 * factory orders with payments, and last month's counter scans so a Party Credit Note can be reconciled.
 * Each dealer deliberately skips some SKUs so the Product Gap matrix has something to show.
 * Run after `npm run seed`. Safe to re-run: it does nothing if the demo data already exists.
 */
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { makeToken } from '../lib/qrToken.js';
import { addMonths, currentMonth } from '../lib/periods.js';
import { recomputeCredit } from '../services/ledger.js';

if (config.isProd) throw new Error('Refusing to seed demo data in production');

let s = 20261130;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

const exists = await pool.query(`SELECT 1 FROM dealers WHERE code = 'DLR-DEL-001'`);
if (exists.rows[0]) {
  console.log('Demo data already present — nothing to do.');
  await pool.end();
  process.exit(0);
}

const products = (await pool.query(`SELECT id, sku, dealer_price, pack_volume_litres FROM products WHERE active`)).rows;
const P = Object.fromEntries(products.map((p) => [p.sku, p]));
if (!P.LUX20) throw new Error('Run `npm run seed` first');

// [code, name, contact, phone, region, state, city, lat, lng, credit limit, SKUs it buys]
const NEW_DEALERS: [string, string, string, string, string, string, string, number, number, number, string[]][] = [
  ['DLR-DEL-001', 'Rajdhani Paints & Sanitary', 'Amit Bansal', '9000000003', 'North', 'Delhi', 'New Delhi', 28.6519, 77.2315, 2_500_000, ['LUX20', 'LUX10', 'EXT20', 'PRM20', 'WPF20', 'PTY40', 'PUE04']],
  ['DLR-LKO-001', 'Awadh Colour House', 'Faisal Siddiqui', '9000000004', 'North', 'Uttar Pradesh', 'Lucknow', 26.8467, 80.9462, 1_500_000, ['LUX20', 'EXT20', 'PRM20', 'PTY40']],
  ['DLR-MUM-001', 'Konkan Paint Mart', 'Rahul Deshmukh', '9000000005', 'West', 'Maharashtra', 'Mumbai', 19.076, 72.8777, 2_500_000, ['LUX20', 'LUX10', 'EXT20', 'WPF20', 'PUE04', 'PRM20']],
  ['DLR-AHM-001', 'Sabarmati Hardware & Paints', 'Hitesh Patel', '9000000006', 'West', 'Gujarat', 'Ahmedabad', 23.0225, 72.5714, 1_200_000, ['LUX20', 'EXT20', 'PTY40']],
  ['DLR-BLR-001', 'Namma Colours', 'Kiran Gowda', '9000000007', 'South', 'Karnataka', 'Bengaluru', 12.9716, 77.5946, 2_000_000, ['LUX20', 'LUX10', 'EXT20', 'WPF20', 'PRM20', 'PTY40']],
  ['DLR-CHE-001', 'Marina Paints Depot', 'Senthil Kumar', '9000000008', 'South', 'Tamil Nadu', 'Chennai', 13.0827, 80.2707, 1_200_000, ['EXT20', 'WPF20', 'PRM20']],
  ['DLR-KOL-001', 'Hooghly Rang Bhandar', 'Subhash Ghosh', '9000000009', 'East', 'West Bengal', 'Kolkata', 22.5726, 88.3639, 1_500_000, ['LUX20', 'EXT20', 'PRM20', 'PTY40', 'WPF20']],
];
const EXISTING_MIX: Record<string, string[]> = {
  'DLR-JPR-001': ['LUX20', 'LUX10', 'EXT20', 'PRM20', 'PTY40'], // skips waterproofing — a classic gap
  'DLR-PUN-001': ['LUX20', 'EXT20', 'PRM20', 'WPF20'], // skips putty
};
const PAINTER_NAMES = ['Ravi Kumar', 'Suresh Yadav', 'Mahesh Patil', 'Anil Verma', 'Deepak Nair', 'Prakash Rao', 'Sanjay Das', 'Vikram Singh', 'Arjun Reddy', 'Manoj Gupta', 'Rakesh Jain', 'Ashok Pillai', 'Naveen Shetty', 'Gopal Mondal'];

const month = currentMonth();
const prev = addMonths(month, -1);
const at = (m: string, day: number, hour = 11) => `${m}-${String(Math.min(day, 28)).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:00+05:30`;

await withTransaction(async (c) => {
  for (const d of NEW_DEALERS) {
    await c.query(
      `INSERT INTO dealers (code, name, contact_person, phone, region, state, city, latitude, longitude, credit_limit, credit_available, address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11)`,
      [...d.slice(0, 10), `Main Market Road, ${d[6]}, ${d[5]}`],
    );
  }
  await c.query(`UPDATE dealers SET address = 'Shop 4, Johari Bazaar, Jaipur 302003' WHERE code = 'DLR-JPR-001' AND address IS NULL`);
  await c.query(`UPDATE dealers SET address = 'Laxmi Road, Pune 411030' WHERE code = 'DLR-PUN-001' AND address IS NULL`);

  const dealers = (await c.query(`SELECT id, code, name, region, city, credit_limit FROM dealers WHERE status = 'active'`)).rows;
  const mix = (code: string) => EXISTING_MIX[code] ?? NEW_DEALERS.find((d) => d[0] === code)?.[10] ?? ['LUX20'];

  let phoneSeq = 9000000100;
  for (const d of dealers) {
    for (let i = 0; i < 3; i++) {
      await c.query(
        `INSERT INTO painters (name, phone, kyc_status, mapped_dealer_id, region, city, nominee_name, nominee_relation)
         VALUES ($1,$2,$3,$4,$5,$6,'Sunita Devi','Spouse') ON CONFLICT (phone) DO NOTHING`,
        [pick(PAINTER_NAMES), String(phoneSeq++), i === 2 ? 'pending' : 'verified', d.id, d.region, d.city],
      );
    }
  }

  // 12 months of factory orders. Older months are delivered and paid; the current month is still in flight.
  let orders = 0;
  for (const d of dealers) {
    const skus = mix(d.code).filter((x) => P[x]);
    const scale = d.credit_limit / 1_500_000;
    for (let k = 11; k >= 0; k--) {
      const m = addMonths(month, -k);
      const n = k === 0 ? 1 : int(1, 2);
      for (let j = 0; j < n; j++) {
        const lines = skus.filter(() => rnd() < 0.7).map((sku) => ({ p: P[sku], q: Math.max(1, Math.round(int(4, 18) * scale)) }));
        if (!lines.length) lines.push({ p: P[skus[0]], q: 6 });
        const subtotal = lines.reduce((a, l) => a + l.q * l.p.dealer_price, 0);
        const gst = 0;
        const freight = 0;
        const grand = Math.round(subtotal * 100) / 100;
        const created = at(m, int(2, 20), int(10, 17));
        const status = k >= 1 ? 'delivered' : pick(['submitted', 'processing', 'dispatched']);
        const seq = (await c.query(`SELECT nextval('factory_order_seq') AS n`)).rows[0].n;
        const no = `ORD-${m.slice(2, 4)}${m.slice(5, 7)}-${seq}`;
        const o = await c.query(
          `INSERT INTO factory_orders (order_number, dealer_id, subtotal, tax_gst, freight, grand_total, payment_terms, delivery_address, status,
             dispatch_docket, carrier, created_at, processing_at, dispatched_at, delivered_at)
           VALUES ($1,$2,$3,$4,$5,$6,'Net 30',(SELECT address FROM dealers WHERE id = $2),$7::factory_order_status,$8,$9,$10::timestamptz,
             CASE WHEN $7::text <> 'submitted' THEN $10::timestamptz + INTERVAL '1 day' END,
             CASE WHEN $7::text IN ('dispatched','delivered') THEN $10::timestamptz + INTERVAL '2 days' END,
             CASE WHEN $7::text = 'delivered' THEN $10::timestamptz + INTERVAL '5 days' END) RETURNING id`,
          [no, d.id, subtotal, gst, freight, grand, status, ['dispatched', 'delivered'].includes(status) ? `LR-${int(100000, 999999)}` : null,
           ['dispatched', 'delivered'].includes(status) ? pick(['VRL Logistics', 'Gati', 'TCI Freight', 'Safexpress']) : null, created],
        );
        for (const l of lines) {
          await c.query(`INSERT INTO factory_order_items (order_id, product_id, quantity, unit_price) VALUES ($1,$2,$3,$4)`, [o.rows[0].id, l.p.id, l.q, l.p.dealer_price]);
        }
        await c.query(
          `INSERT INTO dealer_ledger_entries (dealer_id, entry_type, amount, reference_id, reference_no, description, created_at)
           VALUES ($1,'order',$2,$3,$4,$5,$6::timestamptz)`,
          [d.id, grand, o.rows[0].id, no, `Factory order ${no}`, created],
        );
        if (k >= 2) {
          await c.query(
            `INSERT INTO dealer_ledger_entries (dealer_id, entry_type, amount, reference_no, description, created_at)
             VALUES ($1,'payment',$2,$3,$4,$5::timestamptz + INTERVAL '25 days')`,
            [d.id, -grand, `NEFT-${int(1000000, 9999999)}`, 'Payment received', created],
          );
        }
        orders++;
      }
    }
    await recomputeCredit(c, d.id);
  }

  // Counter scans: last month (closed, ready for CN reconciliation) and this month (draft CNs).
  const admin = (await c.query(`SELECT id FROM internal_users ORDER BY created_at LIMIT 1`)).rows[0];
  let scans = 0;
  for (const [m, label, perDealer] of [[prev, 'A', [8, 22]], [month, 'B', [2, 9]]] as const) {
    const p = P.LUX20;
    const qty = 400;
    const batchNo = `DEMO${m.replace('-', '')}${label}`;
    const prefix = 'ORN-LUX20';
    const b = await c.query(
      `INSERT INTO qr_batches (batch_number, product_id, total_qr_count, cash_value_per_qr, points_per_qr, mfg_date, exp_date, region, campaign, prefix, created_by)
       VALUES ($1,$2,$3,150,300,($4::text || '-01')::date - 60,'2099-12-31','All India','Demo campaign',$5,$6) RETURNING id`,
      [batchNo, p.id, qty, m, prefix, admin?.id ?? null],
    );
    const serials = Array.from({ length: qty }, (_, i) => `${prefix}-${batchNo}-${String(i + 1).padStart(4, '0')}`);
    await c.query(
      `INSERT INTO qr_codes (batch_id, serial_number, encrypted_token, product_id, cash_value, points)
       SELECT $1, s, t, $2, 150, 300 FROM unnest($3::text[], $4::text[]) AS u(s, t)`,
      [b.rows[0].id, p.id, serials, serials.map(makeToken)],
    );
    let next = 0;
    for (const d of dealers) {
      const painters = (await c.query(`SELECT id FROM painters WHERE mapped_dealer_id = $1 AND status = 'active'`, [d.id])).rows;
      if (!painters.length) continue;
      const n = int(perDealer[0], perDealer[1]);
      let valid = 0;
      let rejected = 0;
      for (let i = 0; i < n && next < qty; i++) {
        const serial = serials[next++];
        const painter = pick(painters).id;
        const when = at(m, int(1, m === month ? Math.max(1, Number(new Date().toLocaleDateString('en-CA', { timeZone: config.timezone }).slice(8, 10))) : 28), int(9, 19));
        const qc = await c.query(
          `UPDATE qr_codes SET status = 'redeemed', redeemed_at = $2::timestamptz, redeemed_by_painter_id = $3, redeemed_by_dealer_id = $4
           WHERE serial_number = $1 RETURNING id`,
          [serial, when, painter, d.id],
        );
        const scan = await c.query(
          `INSERT INTO qr_scans (qr_code_id, qr_serial, painter_id, dealer_id, cash_paid, points_earned, status, device_fingerprint, scanned_at)
           VALUES ($1,$2,$3,$4,150,300,'valid',$5,$6::timestamptz) RETURNING id`,
          [qc.rows[0].id, serial, painter, d.id, `demo-${d.code}`, when],
        );
        const bal = await c.query(`UPDATE painters SET reward_points = reward_points + 300, lifetime_cash_earned = lifetime_cash_earned + 150 WHERE id = $1 RETURNING reward_points`, [painter]);
        await c.query(
          `INSERT INTO wallet_transactions (painter_id, type, points_delta, balance_after, reference_id, description, created_at)
           VALUES ($1,'qr_scan',300,$2,$3,$4,$5::timestamptz)`,
          [painter, bal.rows[0].reward_points, scan.rows[0].id, `Orion Royale Luxury Emulsion 20 L · ${serial} · at ${d.name}`, when],
        );
        valid++;
        scans++;
        if (rnd() < 0.12) {
          await c.query(
            `INSERT INTO qr_scans (qr_code_id, qr_serial, painter_id, dealer_id, status, rejection_reason, device_fingerprint, scanned_at)
             VALUES ($1,$2,$3,$4,'rejected','already_redeemed',$5,$6::timestamptz + INTERVAL '3 minutes')`,
            [qc.rows[0].id, serial, painter, d.id, `demo-${d.code}`, when],
          );
          rejected++;
        }
      }
      await c.query(`UPDATE qr_batches SET redeemed_count = redeemed_count + $2 WHERE id = $1`, [b.rows[0].id, valid]);
      // One Party CN per dealer per day, built from the day's scans.
      await c.query(
        `INSERT INTO dealer_credit_notes (cn_number, dealer_id, reconciliation_month, cn_date, total_scans, valid_scans, rejected_scans, total_coupon_cash_value)
         SELECT 'CN-' || to_char(day, 'YYYYMMDD') || '-' || $2::text, $1, to_char(day, 'YYYY-MM'), day, COUNT(*),
                COUNT(*) FILTER (WHERE status = 'valid'), COUNT(*) FILTER (WHERE status = 'rejected'),
                COALESCE(SUM(cash_paid) FILTER (WHERE status = 'valid'), 0)
         FROM (SELECT status, cash_paid, (scanned_at AT TIME ZONE 'Asia/Kolkata')::date AS day FROM qr_scans
               WHERE dealer_id = $1 AND to_char(scanned_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $3) s
         GROUP BY day
         ON CONFLICT (dealer_id, cn_date) DO UPDATE SET total_scans = EXCLUDED.total_scans, valid_scans = EXCLUDED.valid_scans,
           rejected_scans = EXCLUDED.rejected_scans, total_coupon_cash_value = EXCLUDED.total_coupon_cash_value`,
        [d.id, d.code, m],
      );
    }
  }
  console.log(`Demo data: ${NEW_DEALERS.length} dealers (phones 9000000003-09), ${orders} factory orders over 12 months, ${scans} counter scans in ${prev} and ${month}.`);
});
await pool.end();
