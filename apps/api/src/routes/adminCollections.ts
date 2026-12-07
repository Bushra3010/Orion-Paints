import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { regionScope, requirePermission, salesmanDealerSql, salesmanScope } from '../middleware/auth.js';
import { PAYMENT_MODE_LABEL, type PaymentMode } from '../services/ledger.js';

/**
 * Daily payment collection: money received from dealers (UPI / bank transfer and cash) per day, dealer-wise,
 * with the day's total and a day-by-day trend. CN / rebate / cash-discount entries clear dues too, but are
 * adjustments rather than money collected, so they are reported separately.
 */
export const adminCollectionsRouter = Router();

const COLLECTED: PaymentMode[] = ['bank', 'cash'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

adminCollectionsRouter.get('/', requirePermission('dealers', 'view'), async (req, res) => {
  const q = z
    .object({
      date: z.string().regex(DATE).optional(),
      days: z.coerce.number().int().min(7).max(90).default(30),
      region: z.string().max(40).optional(),
    })
    .parse(req.query);
  const today: string = (await pool.query(`SELECT to_char(NOW() AT TIME ZONE $1, 'YYYY-MM-DD') AS d`, [config.timezone])).rows[0].d;
  const date = q.date && q.date <= today ? q.date : today;
  const region = regionScope(req.admin) ?? (q.region && q.region !== 'all' ? q.region : null);

  // $1 timezone, $2 region (NULL = all) — shared by every query below.
  // `sm` is the placeholder holding the salesman id (NULL = all dealers): salesmen only see their own dealers.
  const scope = (sm: string) => `e.entry_type = 'payment' AND ($2::text IS NULL OR d.region = $2) AND ${salesmanDealerSql('d.id', sm)}`;
  const day = `(e.created_at AT TIME ZONE $1)::date`;
  const base = [config.timezone, region];
  const salesman = salesmanScope(req.admin);

  const [entries, trend] = await Promise.all([
    pool.query(
      `SELECT e.id, e.created_at AS "createdAt", -e.amount AS amount, e.payment_mode AS mode, e.reference_no AS reference, e.description,
              d.id AS "dealerId", d.code AS "dealerCode", d.name AS "dealerName", d.city AS "dealerCity", d.region AS "dealerRegion",
              u.name AS "recordedBy"
       FROM dealer_ledger_entries e JOIN dealers d ON d.id = e.dealer_id LEFT JOIN internal_users u ON u.id = e.created_by
       WHERE ${scope('$4')} AND ${day} = $3::date
       ORDER BY e.created_at DESC`,
      [...base, date, salesman],
    ),
    pool.query(
      `SELECT to_char(g.day, 'YYYY-MM-DD') AS date,
              COALESCE(SUM(-e.amount) FILTER (WHERE e.payment_mode = ANY($4)), 0) AS collected,
              COALESCE(SUM(-e.amount) FILTER (WHERE NOT (e.payment_mode = ANY($4))), 0) AS adjusted,
              COUNT(e.id) FILTER (WHERE e.payment_mode = ANY($4))::int AS receipts,
              COUNT(DISTINCT e.dealer_id) FILTER (WHERE e.payment_mode = ANY($4))::int AS dealers
       FROM generate_series($3::date - ($5::int - 1), $3::date, INTERVAL '1 day') AS g(day)
       LEFT JOIN (dealer_ledger_entries e JOIN dealers d ON d.id = e.dealer_id) ON ${scope('$6')} AND ${day} = g.day::date
       GROUP BY g.day ORDER BY g.day`,
      [...base, date, COLLECTED, q.days, salesman],
    ),
  ]);

  const rows = entries.rows.map((r) => ({ ...r, amount: Number(r.amount), modeLabel: PAYMENT_MODE_LABEL[r.mode as PaymentMode] ?? r.mode,
    collected: COLLECTED.includes(r.mode) }));
  const round = (n: number) => Math.round(n * 100) / 100;
  const byMode = (Object.keys(PAYMENT_MODE_LABEL) as PaymentMode[]).map((m) => {
    const list = rows.filter((r) => r.mode === m);
    return { mode: m, label: PAYMENT_MODE_LABEL[m], collected: COLLECTED.includes(m), amount: round(list.reduce((s, r) => s + r.amount, 0)), receipts: list.length };
  });
  const dealers = new Map<string, { dealerId: string; dealerCode: string; dealerName: string; dealerCity: string; dealerRegion: string;
    collected: number; adjusted: number; receipts: number; modes: Set<string> }>();
  for (const r of rows) {
    const d = dealers.get(r.dealerId) ?? { dealerId: r.dealerId, dealerCode: r.dealerCode, dealerName: r.dealerName, dealerCity: r.dealerCity,
      dealerRegion: r.dealerRegion, collected: 0, adjusted: 0, receipts: 0, modes: new Set<string>() };
    if (r.collected) d.collected += r.amount;
    else d.adjusted += r.amount;
    d.receipts++;
    d.modes.add(r.modeLabel);
    dealers.set(r.dealerId, d);
  }

  res.json({
    date,
    today,
    region,
    totals: {
      collected: round(rows.filter((r) => r.collected).reduce((s, r) => s + r.amount, 0)),
      adjusted: round(rows.filter((r) => !r.collected).reduce((s, r) => s + r.amount, 0)),
      receipts: rows.filter((r) => r.collected).length,
      dealers: new Set(rows.filter((r) => r.collected).map((r) => r.dealerId)).size,
    },
    byMode,
    byDealer: [...dealers.values()]
      .map((d) => ({ ...d, collected: round(d.collected), adjusted: round(d.adjusted), modes: [...d.modes] }))
      .sort((a, b) => b.collected - a.collected || b.adjusted - a.adjusted),
    entries: rows,
    trend: trend.rows.map((t) => ({ ...t, collected: Number(t.collected), adjusted: Number(t.adjusted) })),
  });
});
