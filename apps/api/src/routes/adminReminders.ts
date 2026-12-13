import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { assertDealerAccess, requirePermission, salesmanScope } from '../middleware/auth.js';
import { dealerDues, maybeRunReminderSweep, reminderSettings, runReminderSweep, sendManualReminder } from '../services/reminders.js';

/**
 * Payment reminders (bills fall due `credit_days` after the bill date, 60 by default). HQ sees every dealer with dues,
 * a salesman only their own; both can send a reminder now. HQ runs the automatic sweep and sets its schedule.
 */
export const adminRemindersRouter = Router();

adminRemindersRouter.get('/', requirePermission('dealers', 'view'), async (req, res) => {
  const q = z.object({ stage: z.enum(['all', 'overdue', 'due', 'upcoming', 'later']).default('all'), search: z.string().trim().max(80).optional() }).parse(req.query);
  await maybeRunReminderSweep();
  const settings = await reminderSettings();
  const salesmanId = salesmanScope(req.admin);
  let rows = await dealerDues(pool, { salesmanId, daysBefore: settings.daysBefore });
  const totals = {
    dealers: rows.length,
    outstanding: Math.round(rows.reduce((a, r) => a + r.totalDue, 0) * 100) / 100,
    overdue: Math.round(rows.reduce((a, r) => a + r.overdueAmount, 0) * 100) / 100,
    overdueDealers: rows.filter((r) => r.stage === 'overdue').length,
    dueSoon: Math.round(rows.reduce((a, r) => a + r.dueSoonAmount, 0) * 100) / 100,
    openFollowUps: rows.filter((r) => r.followUp).length,
  };
  if (q.stage === 'later') rows = rows.filter((r) => !r.stage);
  else if (q.stage !== 'all') rows = rows.filter((r) => r.stage === q.stage);
  if (q.search) {
    const s = q.search.toLowerCase();
    rows = rows.filter((r) => `${r.dealerName} ${r.dealerCode} ${r.city} ${r.salesmanName ?? ''}`.toLowerCase().includes(s));
  }
  const history = await pool.query(
    `SELECT r.id, r.dealer_id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode", r.kind, r.stage, r.channels, r.amount_due AS "amountDue",
            r.overdue_amount AS "overdueAmount", r.message, r.created_at AS "createdAt", u.name AS "sentByName"
     FROM payment_reminders r JOIN dealers d ON d.id = r.dealer_id LEFT JOIN internal_users u ON u.id = r.sent_by
     WHERE ($1::uuid IS NULL OR d.salesman_id = $1::uuid) ORDER BY r.created_at DESC LIMIT 50`,
    [salesmanId],
  );
  res.json({ settings, totals, dealers: rows, history: history.rows });
});

/** Send a reminder now: HQ with dealers.edit, or the dealer's own salesman. */
adminRemindersRouter.post('/send', requirePermission('dealers', 'view'), async (req, res) => {
  const { dealerId } = z.object({ dealerId: z.string().uuid() }).parse(req.body);
  if (!req.admin!.is_salesman && !req.admin!.permissions.dealers?.edit) throw new HttpError(403, 'forbidden', 'Requires permission dealers.edit');
  await assertDealerAccess(req.admin, dealerId);
  const r = await sendManualReminder(dealerId, { id: req.admin!.id, name: req.admin!.name });
  await auditFromReq(req, { action: 'payment_reminder.send', entityType: 'dealer', entityId: dealerId, metadata: { stage: r.stage, channels: r.channels } });
  res.status(201).json({ reminder: r });
});

/** Run the automatic sweep now (it also runs once a day on its own). */
adminRemindersRouter.post('/run', requirePermission('dealers', 'edit'), async (req, res) => {
  if (req.admin!.is_salesman) throw new HttpError(403, 'forbidden', 'Only HQ can run the reminder sweep');
  const out = await runReminderSweep({ force: true });
  await auditFromReq(req, { action: 'payment_reminder.run', entityType: 'reminder_settings', metadata: out });
  res.json(out);
});

adminRemindersRouter.put('/settings', requirePermission('dealers', 'approve'), async (req, res) => {
  if (req.admin!.is_salesman) throw new HttpError(403, 'forbidden', 'Only HQ can change reminder settings');
  const body = z.object({
    autoEnabled: z.boolean(),
    daysBefore: z.number().int().min(0).max(30),
    repeatDays: z.number().int().min(1).max(30),
    smsEnabled: z.boolean(),
  }).parse(req.body);
  await pool.query(
    `UPDATE reminder_settings SET auto_enabled = $1, days_before = $2, repeat_days = $3, sms_enabled = $4, updated_by = $5, updated_at = NOW() WHERE id = 1`,
    [body.autoEnabled, body.daysBefore, body.repeatDays, body.smsEnabled, req.admin!.id],
  );
  await auditFromReq(req, { action: 'payment_reminder.settings', entityType: 'reminder_settings', metadata: body });
  res.json({ settings: await reminderSettings() });
});
