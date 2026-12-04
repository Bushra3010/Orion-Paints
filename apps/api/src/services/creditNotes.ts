import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { audit } from '../lib/audit.js';
import { monthLabel } from '../lib/periods.js';
import { postLedger } from './ledger.js';

/** Audit actor for jobs that run without a person (actor_id is NOT NULL in audit_logs). */
export const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';

/** approval: a finished day's CN posts when an admin approves it. auto: finished days post by themselves. */
export type CnPostingMode = 'approval' | 'auto';

export async function cnSettings(q: Queryable = pool) {
  const { rows } = await q.query(
    `SELECT s.posting_mode AS "postingMode", s.updated_at AS "updatedAt", u.name AS "updatedBy"
     FROM cn_settings s LEFT JOIN internal_users u ON u.id = s.updated_by WHERE s.id = 1`,
  );
  return rows[0] as { postingMode: CnPostingMode; updatedAt: string; updatedBy: string | null };
}

/** "05 Dec 2026" for a daily CN, "November 2026" for a legacy monthly one. */
export function cnPeriodLabel(cn: { periodKind?: string; date?: string; month: string }): string {
  if (cn.periodKind === 'month' || !cn.date) return monthLabel(cn.month);
  return new Date(`${cn.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Today's business date (IST) as YYYY-MM-DD. */
export async function businessToday(q: Queryable = pool): Promise<string> {
  const { rows } = await q.query(`SELECT to_char(NOW() AT TIME ZONE $1, 'YYYY-MM-DD') AS d`, [config.timezone]);
  return rows[0].d;
}

/**
 * Auto mode: every CN whose day (or legacy month) is over and that is still draft / under verification is
 * approved at its current amount and posted on the dealer's party ledger. Disputed CNs are left for a person.
 * Runs from the daily cron and whenever the CN desk or a dealer's ledger is opened, so postings appear without
 * waiting for the job. Safe to run concurrently (SKIP LOCKED) and repeatedly (posted once only).
 */
export async function autoPostCreditNotes(): Promise<number> {
  if ((await cnSettings()).postingMode !== 'auto') return 0;
  return withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT cn.id, cn.dealer_id, cn.cn_number, cn.cn_date::text AS date, cn.period_kind AS "periodKind", cn.reconciliation_month AS month,
              cn.total_coupon_cash_value + cn.adjustments AS amount
       FROM dealer_credit_notes cn
       WHERE cn.status IN ('draft', 'under_verification') AND cn.posted_at IS NULL
         AND ((cn.period_kind = 'day' AND cn.cn_date < (NOW() AT TIME ZONE $1)::date)
           OR (cn.period_kind = 'month' AND cn.reconciliation_month < to_char(NOW() AT TIME ZONE $1, 'YYYY-MM')))
       ORDER BY cn.cn_date, cn.id
       FOR UPDATE OF cn SKIP LOCKED`,
      [config.timezone],
    );
    for (const cn of rows) {
      const amount = Math.max(0, Math.round(Number(cn.amount) * 100) / 100);
      await c.query(`SELECT id FROM dealers WHERE id = $1 FOR UPDATE`, [cn.dealer_id]);
      if (amount > 0) {
        await postLedger(c, { dealerId: cn.dealer_id, type: 'credit_note', amount: -amount, referenceId: cn.id, referenceNo: cn.cn_number,
          description: `Credit note ${cn.cn_number} · coupons ${cnPeriodLabel(cn)} (auto-posted)` });
      }
      await c.query(
        `UPDATE dealer_credit_notes SET status = 'approved', approved_amount = $2::numeric, approved_by = NULL, approved_at = NOW(),
           posted_at = CASE WHEN $2::numeric > 0 THEN NOW() END, auto_posted = TRUE, updated_at = NOW() WHERE id = $1`,
        [cn.id, amount],
      );
      await audit({ actorId: SYSTEM_ACTOR, actorRole: 'system', action: 'cn.auto_post', entityType: 'credit_note', entityId: cn.id, ip: null,
        metadata: { cnNumber: cn.cn_number, amount } }, c);
    }
    return rows.length;
  });
}
