import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { sendTextSms } from '../lib/sms.js';
import { notify } from './notifications.js';

/**
 * Payment reminders. Every bill falls due `dealers.credit_days` (60 by default) after its bill date. A dealer is
 *  - upcoming: a bill falls due within `days_before` days,
 *  - due:      a bill falls due today,
 *  - overdue:  a bill is past its due date and not fully paid.
 * The daily sweep reminds the dealer (app notification + SMS) and their salesman, again every `repeat_days` while dues
 * stay open or sooner when the stage gets worse, and opens a "payment follow-up" task for the salesman once a bill is
 * overdue. Reminders stop by themselves when the bills are paid: only bills with money still due count, and the
 * follow-up task closes itself once nothing is overdue. HQ and salesmen can also send a reminder by hand.
 */

export type Stage = 'upcoming' | 'due' | 'overdue';
const RANK: Record<Stage, number> = { upcoming: 1, due: 2, overdue: 3 };

export interface ReminderSettings { autoEnabled: boolean; daysBefore: number; repeatDays: number; smsEnabled: boolean; lastRunAt: string | null }

export async function reminderSettings(q: Queryable = pool): Promise<ReminderSettings> {
  const { rows } = await q.query(
    `SELECT auto_enabled AS "autoEnabled", days_before AS "daysBefore", repeat_days AS "repeatDays", sms_enabled AS "smsEnabled",
            last_run_at AS "lastRunAt" FROM reminder_settings WHERE id = 1`,
  );
  return rows[0];
}

export interface DealerDues {
  dealerId: string; dealerName: string; dealerCode: string; city: string; phone: string; status: string; creditDays: number;
  salesmanId: string | null; salesmanName: string | null;
  totalDue: number; overdueAmount: number; overdueBills: number; maxOverdueDays: number;
  dueSoonAmount: number; nextDueDate: string | null; stage: Stage | null;
  bills: { id: string; billNo: string; billDate: string; dueDate: string; due: number; overdueDays: number }[];
  lastReminder: { at: string; kind: string; stage: string; channels: string[] } | null;
  followUp: { id: string; status: string; updatedAt: string; lastNote: string | null } | null;
}

/**
 * Open dues of every dealer (or one), oldest bill first, with the reminder stage. `salesmanId` limits to a salesman's
 * dealers; `daysBefore` sets how far ahead "upcoming" looks.
 */
export async function dealerDues(q: Queryable, opts: { salesmanId?: string | null; dealerId?: string; daysBefore: number }): Promise<DealerDues[]> {
  const { rows } = await q.query(
    `WITH bills AS (
       SELECT d.id AS dealer_id, COALESCE(b.order_id, b.debit_entry_id) AS bill_id,
              COALESCE(o.order_number, e.reference_no, 'DN') AS bill_no, (b.bill_date AT TIME ZONE $1)::date AS bill_date,
              (b.bill_date AT TIME ZONE $1)::date + d.credit_days AS due_date, b.due
       FROM dealers d
       CROSS JOIN LATERAL dealer_bill_items(d.id) b
       LEFT JOIN factory_orders o ON o.id = b.order_id
       LEFT JOIN dealer_ledger_entries e ON e.id = b.debit_entry_id
       WHERE b.due > 0 AND d.status <> 'archived'
         AND ($2::uuid IS NULL OR d.salesman_id = $2::uuid) AND ($3::uuid IS NULL OR d.id = $3::uuid)
     ), today AS (SELECT (NOW() AT TIME ZONE $1)::date AS t)
     SELECT d.id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode", d.city, d.phone, d.status, d.credit_days AS "creditDays",
            d.salesman_id AS "salesmanId", sm.name AS "salesmanName",
            SUM(b.due) AS "totalDue",
            COALESCE(SUM(b.due) FILTER (WHERE b.due_date < today.t), 0) AS "overdueAmount",
            COUNT(*) FILTER (WHERE b.due_date < today.t)::int AS "overdueBills",
            COALESCE(MAX(today.t - b.due_date) FILTER (WHERE b.due_date < today.t), 0)::int AS "maxOverdueDays",
            COALESCE(SUM(b.due) FILTER (WHERE b.due_date >= today.t AND b.due_date <= today.t + $4::int), 0) AS "dueSoonAmount",
            MIN(b.due_date) FILTER (WHERE b.due_date >= today.t)::text AS "nextDueDate",
            CASE WHEN bool_or(b.due_date < today.t) THEN 'overdue'
                 WHEN bool_or(b.due_date = today.t) THEN 'due'
                 WHEN bool_or(b.due_date <= today.t + $4::int) THEN 'upcoming' END AS stage,
            json_agg(json_build_object('id', b.bill_id, 'billNo', b.bill_no, 'billDate', b.bill_date, 'dueDate', b.due_date, 'due', b.due,
                                       'overdueDays', today.t - b.due_date) ORDER BY b.bill_date, b.bill_no) AS bills,
            (SELECT json_build_object('at', r.created_at, 'kind', r.kind, 'stage', r.stage, 'channels', r.channels)
               FROM payment_reminders r WHERE r.dealer_id = d.id ORDER BY r.created_at DESC LIMIT 1) AS "lastReminder",
            (SELECT json_build_object('id', t.id, 'status', t.status, 'updatedAt', t.updated_at,
                      'lastNote', (SELECT u.note FROM salesman_task_updates u WHERE u.task_id = t.id ORDER BY u.created_at DESC LIMIT 1))
               FROM salesman_tasks t WHERE t.dealer_id = d.id AND t.task_type IN ('payment_followup', 'payment_collection')
                 AND t.status IN ('pending', 'in_progress') ORDER BY t.created_at DESC LIMIT 1) AS "followUp"
     FROM bills b JOIN dealers d ON d.id = b.dealer_id LEFT JOIN internal_users sm ON sm.id = d.salesman_id CROSS JOIN today
     GROUP BY d.id, sm.name, today.t
     ORDER BY "overdueAmount" DESC, "totalDue" DESC`,
    [config.timezone, opts.salesmanId ?? null, opts.dealerId ?? null, opts.daysBefore],
  );
  return rows.map((r) => ({
    ...r, totalDue: Number(r.totalDue), overdueAmount: Number(r.overdueAmount), dueSoonAmount: Number(r.dueSoonAmount),
    bills: (r.bills as DealerDues['bills']).map((b) => ({ ...b, due: Number(b.due) })),
  }));
}

const inr = (n: number) => `Rs ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const dmy = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}-${m}-${y}`; };

function reminderText(d: DealerDues, stage: Stage) {
  if (stage === 'overdue') {
    return `Payment overdue: ${inr(d.overdueAmount)} on ${d.overdueBills} bill${d.overdueBills === 1 ? '' : 's'} (oldest ${d.maxOverdueDays} days past due). `
      + `Total outstanding ${inr(d.totalDue)}. Please pay at the earliest.`;
  }
  if (stage === 'due') return `Payment due today. Total outstanding ${inr(d.totalDue)}. Please pay today to stay within your ${d.creditDays}-day credit.`;
  return `Payment reminder: ${inr(d.dueSoonAmount)} falls due on ${d.nextDueDate ? dmy(d.nextDueDate) : 'soon'}. Total outstanding ${inr(d.totalDue)}.`;
}

/** Sends one reminder: dealer app notification + SMS, a notification to the dealer's salesman, and a log row. */
export async function sendReminder(c: Queryable, d: DealerDues, kind: 'auto' | 'manual', sentBy: { id: string; name: string } | null, settings: ReminderSettings) {
  const stage: Stage = d.stage ?? 'upcoming';
  const message = reminderText(d, stage);
  const channels = ['app'];
  await notify(c, { type: 'dealer', id: d.dealerId }, {
    kind: 'payment_reminder', title: stage === 'overdue' ? 'Payment overdue' : stage === 'due' ? 'Payment due today' : 'Payment due soon',
    body: message, link: '/dealer/ledger',
  });
  if (settings.smsEnabled && (await sendTextSms(d.phone, `Orion Paints: ${message}`))) channels.push('sms');
  if (d.salesmanId) {
    await notify(c, { type: 'staff', id: d.salesmanId }, {
      kind: 'payment_followup',
      title: `Follow up: ${d.dealerName} ${stage === 'overdue' ? `· ${inr(d.overdueAmount)} overdue` : `· ${inr(d.totalDue)} outstanding`}`,
      body: `${kind === 'manual' && sentBy ? `${sentBy.name} sent` : 'Sent'} a payment reminder to ${d.dealerName} (${d.dealerCode}). ${message}`,
      link: '/payment-reminders',
    });
    channels.push('salesman');
  }
  const { rows } = await c.query(
    `INSERT INTO payment_reminders (dealer_id, salesman_id, kind, stage, channels, amount_due, overdue_amount, bills, message, sent_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, created_at AS "createdAt"`,
    [d.dealerId, d.salesmanId, kind, stage, channels, d.totalDue, d.overdueAmount,
      JSON.stringify(d.bills.map((b) => ({ billNo: b.billNo, dueDate: b.dueDate, due: b.due }))), message, sentBy?.id ?? null],
  );
  return { id: rows[0].id as string, createdAt: rows[0].createdAt as string, stage, channels, message };
}

/** Manual reminder from the portal (HQ, or the dealer's own salesman). */
export async function sendManualReminder(dealerId: string, by: { id: string; name: string }) {
  const settings = await reminderSettings();
  const [d] = await dealerDues(pool, { dealerId, daysBefore: settings.daysBefore });
  if (!d) throw new HttpError(409, 'nothing_due', 'This dealer has no dues to remind about');
  return withTransaction((c) => sendReminder(c, d, 'manual', by, settings));
}

/**
 * Daily sweep. With `force` it runs even if it already ran today (HQ's "Run now"). Returns what it did.
 */
export async function runReminderSweep(opts: { force?: boolean } = {}) {
  const settings = await reminderSettings();
  const claimed = await pool.query(
    `UPDATE reminder_settings SET last_run_at = NOW()
     WHERE id = 1 AND ($1 OR last_run_at IS NULL OR (last_run_at AT TIME ZONE $2)::date < (NOW() AT TIME ZONE $2)::date)
     RETURNING id`,
    [Boolean(opts.force), config.timezone],
  );
  const out = { ran: Boolean(claimed.rowCount), sent: 0, followUpsOpened: 0, followUpsClosed: 0 };
  if (!claimed.rowCount) return out;

  const dues = await dealerDues(pool, { daysBefore: settings.daysBefore });
  if (settings.autoEnabled) {
    for (const d of dues) {
      if (!d.stage) continue;
      const last = await pool.query(
        `SELECT stage, created_at FROM payment_reminders WHERE dealer_id = $1 AND kind = 'auto' ORDER BY created_at DESC LIMIT 1`,
        [d.dealerId],
      );
      const prev = last.rows[0];
      const daysSince = prev ? (Date.now() - new Date(prev.created_at).getTime()) / 86_400_000 : Infinity;
      const worse = prev && RANK[d.stage] > RANK[prev.stage as Stage];
      if (daysSince + 0.01 < settings.repeatDays && !worse) continue;
      await withTransaction((c) => sendReminder(c, d, 'auto', null, settings));
      out.sent++;
    }
  }
  // Follow-up tasks: one open task per overdue dealer for their salesman; closed once nothing is overdue.
  await withTransaction(async (c) => {
    for (const d of dues) {
      if (d.stage !== 'overdue' || !d.salesmanId) continue;
      const open = await c.query(
        `SELECT 1 FROM salesman_tasks WHERE dealer_id = $1 AND task_type = 'payment_followup' AND status IN ('pending', 'in_progress')`, [d.dealerId]);
      if (open.rows[0]) continue;
      await openFollowUp(c, d);
      out.followUpsOpened++;
    }
    const overdueIds = dues.filter((d) => d.stage === 'overdue').map((d) => d.dealerId);
    const closed = await c.query(
      `UPDATE salesman_tasks SET status = 'completed', completed_at = NOW(), updated_at = NOW()
       WHERE source = 'reminder' AND status IN ('pending', 'in_progress') AND NOT (dealer_id = ANY($1::uuid[])) RETURNING id`,
      [overdueIds],
    );
    for (const t of closed.rows) {
      await c.query(`INSERT INTO salesman_task_updates (task_id, author_name, status, note) VALUES ($1, 'System', 'completed', $2)`,
        [t.id, 'Overdue bills are cleared — follow-up closed automatically.']);
    }
    out.followUpsClosed = closed.rowCount ?? 0;
  });
  return out;
}

async function openFollowUp(c: PoolClient, d: DealerDues) {
  const { rows } = await c.query(
    `INSERT INTO salesman_tasks (task_type, title, assigned_to, dealer_id, area, due_date, instructions, source)
     VALUES ('payment_followup', $1, $2, $3, $4, (NOW() AT TIME ZONE $6)::date + 3, $5, 'reminder') RETURNING id`,
    [`Collect overdue payment · ${d.dealerName}`, d.salesmanId, d.dealerId, d.city,
      `${inr(d.overdueAmount)} overdue on ${d.overdueBills} bill${d.overdueBills === 1 ? '' : 's'} (oldest ${d.maxOverdueDays} days past the ${d.creditDays}-day credit). `
      + `Total outstanding ${inr(d.totalDue)}. Visit or call the dealer and update this task with the commitment or payment received.`,
      config.timezone],
  );
  await notify(c, { type: 'staff', id: d.salesmanId! }, {
    kind: 'task_assigned', title: `New follow-up: ${d.dealerName}`, body: `${inr(d.overdueAmount)} overdue. Open the task to update it.`, link: `/tasks?open=${rows[0].id}`,
  });
}

/** Runs the sweep at most once a day; used on page loads so reminders go out even without a scheduler. */
export async function maybeRunReminderSweep() {
  try {
    return await runReminderSweep();
  } catch (e) {
    console.error('reminder sweep failed', e);
    return null;
  }
}
