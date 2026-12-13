import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { requirePermission, salesmanScope } from '../middleware/auth.js';
import { listNotifications, markRead, notify } from '../services/notifications.js';
import { SALESMAN_DEPARTMENT } from '../services/salesmen.js';

/**
 * Salesman tasks: HQ assigns field work (collect a payment, meet a dealer, appoint a new dealer, follow up dues, visit a
 * market) with a dealer or area, due date and instructions. The salesman sees only their own tasks and posts updates
 * (pending → in progress → completed); HQ sees every salesman's tasks and updates.
 */
export const adminTasksRouter = Router();

export const TASK_TYPES = ['payment_collection', 'dealer_meeting', 'new_dealer', 'payment_followup', 'market_visit', 'other'] as const;
const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const;

const TASK_SELECT = `SELECT t.id, t.task_type AS "taskType", t.title, t.assigned_to AS "assignedTo", u.name AS "assigneeName",
  t.dealer_id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode", d.city AS "dealerCity", t.area, t.due_date::text AS "dueDate",
  t.instructions, t.status, t.source, t.created_at AS "createdAt", t.updated_at AS "updatedAt", t.completed_at AS "completedAt",
  cb.name AS "createdByName",
  (t.status IN ('pending', 'in_progress') AND t.due_date < (NOW() AT TIME ZONE '${config.timezone}')::date) AS overdue,
  (SELECT COUNT(*)::int FROM salesman_task_updates x WHERE x.task_id = t.id) AS "updateCount",
  (SELECT json_build_object('note', x.note, 'status', x.status, 'authorName', x.author_name, 'createdAt', x.created_at)
     FROM salesman_task_updates x WHERE x.task_id = t.id ORDER BY x.created_at DESC LIMIT 1) AS "lastUpdate"
  FROM salesman_tasks t JOIN internal_users u ON u.id = t.assigned_to
  LEFT JOIN dealers d ON d.id = t.dealer_id LEFT JOIN internal_users cb ON cb.id = t.created_by`;

/** HQ-only actions (create, edit, cancel): tasks.edit and not a salesman. */
function assertHqEditor(req: Parameters<Parameters<typeof adminTasksRouter.post>[1]>[0]) {
  if (req.admin!.is_salesman || !req.admin!.permissions.tasks?.edit) throw new HttpError(403, 'forbidden', 'Requires permission tasks.edit');
}

async function loadTask(id: string, salesmanId: string | null) {
  const { rows } = await pool.query(`${TASK_SELECT} WHERE t.id = $1 AND ($2::uuid IS NULL OR t.assigned_to = $2::uuid)`, [id, salesmanId]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Task not found');
  const updates = await pool.query(
    `SELECT id, status, note, author_name AS "authorName", created_at AS "createdAt" FROM salesman_task_updates WHERE task_id = $1 ORDER BY created_at DESC`,
    [id],
  );
  return { ...rows[0], updates: updates.rows };
}

adminTasksRouter.get('/', requirePermission('tasks', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum([...TASK_STATUSES, 'open', 'overdue', 'all']).default('open'),
    assignedTo: z.string().uuid().optional(),
    dealerId: z.string().uuid().optional(),
    taskType: z.enum(TASK_TYPES).optional(),
    search: z.string().trim().max(80).optional(),
  }).parse(req.query);
  const mine = salesmanScope(req.admin);
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (mine) add('t.assigned_to = ?', mine);
  else if (q.assignedTo) add('t.assigned_to = ?', q.assignedTo);
  if (q.dealerId) add('t.dealer_id = ?', q.dealerId);
  if (q.taskType) add('t.task_type = ?', q.taskType);
  if (q.search) add(`(t.title ILIKE ? OR d.name ILIKE $${params.length + 1} OR t.area ILIKE $${params.length + 1})`, `%${q.search}%`);
  if (q.status === 'open') where.push(`t.status IN ('pending', 'in_progress')`);
  else if (q.status === 'overdue') where.push(`t.status IN ('pending', 'in_progress') AND t.due_date < (NOW() AT TIME ZONE '${config.timezone}')::date`);
  else if (q.status !== 'all') add('t.status = ?', q.status);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const scopeParams = mine ? [mine] : [];
  const [tasks, summary] = await Promise.all([
    pool.query(`${TASK_SELECT} ${w} ORDER BY (t.status IN ('pending', 'in_progress')) DESC, t.due_date NULLS LAST, t.created_at DESC LIMIT 300`, params),
    // Per salesman: open, in progress, overdue, completed in the last 30 days, latest update.
    pool.query(
      `SELECT u.id, u.name,
              COUNT(t.id) FILTER (WHERE t.status = 'pending')::int AS pending,
              COUNT(t.id) FILTER (WHERE t.status = 'in_progress')::int AS "inProgress",
              COUNT(t.id) FILTER (WHERE t.status IN ('pending', 'in_progress') AND t.due_date < (NOW() AT TIME ZONE '${config.timezone}')::date)::int AS overdue,
              COUNT(t.id) FILTER (WHERE t.status = 'completed' AND t.completed_at > NOW() - INTERVAL '30 days')::int AS "completed30d",
              (SELECT MAX(x.created_at) FROM salesman_task_updates x JOIN salesman_tasks tt ON tt.id = x.task_id WHERE tt.assigned_to = u.id) AS "lastUpdateAt"
       FROM internal_users u LEFT JOIN salesman_tasks t ON t.assigned_to = u.id
       WHERE u.department = '${SALESMAN_DEPARTMENT}' AND u.status = 'active' ${mine ? 'AND u.id = $1' : ''}
       GROUP BY u.id ORDER BY u.name`,
      scopeParams,
    ),
  ]);
  res.json({ tasks: tasks.rows, salesmen: summary.rows, taskTypes: TASK_TYPES });
});

adminTasksRouter.get('/:id', requirePermission('tasks', 'view'), async (req, res) => {
  res.json({ task: await loadTask(z.string().uuid().parse(req.params.id), salesmanScope(req.admin)) });
});

const taskSchema = z.object({
  taskType: z.enum(TASK_TYPES),
  title: z.string().trim().min(3).max(160),
  assignedTo: z.string().uuid(),
  dealerId: z.string().uuid().nullish(),
  area: z.string().trim().max(120).nullish(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  instructions: z.string().trim().max(2000).nullish(),
});

async function assertAssignable(assignedTo: string, dealerId: string | null | undefined) {
  const s = await pool.query(`SELECT name FROM internal_users WHERE id = $1 AND department = $2 AND status = 'active'`, [assignedTo, SALESMAN_DEPARTMENT]);
  if (!s.rows[0]) throw new HttpError(400, 'validation_error', 'assignedTo: Choose an active salesman');
  if (dealerId) {
    const d = await pool.query(`SELECT salesman_id FROM dealers WHERE id = $1`, [dealerId]);
    if (!d.rows[0]) throw new HttpError(400, 'validation_error', 'dealerId: Dealer not found');
    // A salesman only ever sees their own dealers, so a task about someone else's dealer would be unworkable.
    if (d.rows[0].salesman_id !== assignedTo) throw new HttpError(400, 'validation_error', 'dealerId: This dealer is not assigned to that salesman');
  }
  return s.rows[0].name as string;
}

adminTasksRouter.post('/', requirePermission('tasks', 'view'), async (req, res) => {
  assertHqEditor(req);
  const body = taskSchema.parse(req.body);
  await assertAssignable(body.assignedTo, body.dealerId);
  const id = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO salesman_tasks (task_type, title, assigned_to, dealer_id, area, due_date, instructions, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [body.taskType, body.title, body.assignedTo, body.dealerId ?? null, body.area ?? null, body.dueDate ?? null, body.instructions ?? null, req.admin!.id],
    );
    await notify(c, { type: 'staff', id: body.assignedTo }, {
      kind: 'task_assigned', title: `New task: ${body.title}`,
      body: `${req.admin!.name} assigned you a task${body.dueDate ? ` due ${body.dueDate}` : ''}.${body.instructions ? ` ${body.instructions.slice(0, 200)}` : ''}`,
      link: `/tasks?open=${rows[0].id}`,
    });
    await auditFromReq(req, { action: 'task.create', entityType: 'salesman_task', entityId: rows[0].id, metadata: { ...body } }, c);
    return rows[0].id as string;
  });
  res.status(201).json({ task: await loadTask(id, null) });
});

adminTasksRouter.patch('/:id', requirePermission('tasks', 'view'), async (req, res) => {
  assertHqEditor(req);
  const id = z.string().uuid().parse(req.params.id);
  const body = taskSchema.partial().extend({ status: z.literal('cancelled').optional() }).parse(req.body);
  const cur = (await pool.query(`SELECT assigned_to, dealer_id FROM salesman_tasks WHERE id = $1`, [id])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found', 'Task not found');
  if (body.assignedTo !== undefined || body.dealerId !== undefined) {
    await assertAssignable(body.assignedTo ?? cur.assigned_to, body.dealerId === undefined ? cur.dealer_id : body.dealerId);
  }
  const cols: Record<string, string> = { taskType: 'task_type', title: 'title', assignedTo: 'assigned_to', dealerId: 'dealer_id', area: 'area',
    dueDate: 'due_date', instructions: 'instructions', status: 'status' };
  const keys = Object.keys(cols).filter((k) => k in req.body && (body as Record<string, unknown>)[k] !== undefined);
  if (!keys.length) throw new HttpError(400, 'validation_error', 'No fields to update');
  await withTransaction(async (c) => {
    await c.query(`UPDATE salesman_tasks SET ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
      [id, ...keys.map((k) => (body as Record<string, unknown>)[k] ?? null)]);
    if (body.status === 'cancelled') {
      await c.query(`INSERT INTO salesman_task_updates (task_id, author_id, author_name, status, note) VALUES ($1,$2,$3,'cancelled',$4)`,
        [id, req.admin!.id, req.admin!.name, 'Task cancelled by HQ']);
    }
    if (body.assignedTo && body.assignedTo !== cur.assigned_to) {
      await notify(c, { type: 'staff', id: body.assignedTo }, { kind: 'task_assigned', title: 'Task assigned to you', body: `${req.admin!.name} moved a task to you.`, link: `/tasks?open=${id}` });
    }
    await auditFromReq(req, { action: 'task.update', entityType: 'salesman_task', entityId: id, metadata: { fields: keys } }, c);
  });
  res.json({ task: await loadTask(id, null) });
});

/** The salesman's update (or HQ's on their behalf): a note and the new status. */
adminTasksRouter.post('/:id/updates', requirePermission('tasks', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({ status: z.enum(['pending', 'in_progress', 'completed']), note: z.string().trim().min(2).max(2000) }).parse(req.body);
  const mine = salesmanScope(req.admin);
  const t = (await pool.query(`SELECT assigned_to, status, title, created_by FROM salesman_tasks WHERE id = $1`, [id])).rows[0];
  if (!t || (mine && t.assigned_to !== mine)) throw new HttpError(404, 'not_found', 'Task not found');
  if (!mine && !req.admin!.permissions.tasks?.edit) throw new HttpError(403, 'forbidden', 'Only the assigned salesman or HQ with tasks.edit can update this task');
  if (t.status === 'cancelled') throw new HttpError(409, 'task_closed', 'This task was cancelled');
  await withTransaction(async (c) => {
    await c.query(
      `UPDATE salesman_tasks SET status = $2::varchar, updated_at = NOW(),
         completed_at = CASE WHEN $2::varchar = 'completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END WHERE id = $1`,
      [id, body.status],
    );
    await c.query(`INSERT INTO salesman_task_updates (task_id, author_id, author_name, status, note) VALUES ($1,$2,$3,$4,$5)`,
      [id, req.admin!.id, req.admin!.name, body.status, body.note]);
    if (mine && t.created_by) {
      await notify(c, { type: 'staff', id: t.created_by }, {
        kind: 'task_update', title: `${req.admin!.name}: ${t.title}`, body: `${body.status.replace('_', ' ')} — ${body.note.slice(0, 200)}`, link: `/tasks?open=${id}`,
      });
    }
    await auditFromReq(req, { action: 'task.progress', entityType: 'salesman_task', entityId: id, metadata: { status: body.status } }, c);
  });
  res.status(201).json({ task: await loadTask(id, mine) });
});

/** The signed-in staff member's own notifications (task assignments, payment follow-ups). */
export const adminNotificationsRouter = Router();
adminNotificationsRouter.get('/', async (req, res) => {
  res.json(await listNotifications({ type: 'staff', id: req.admin!.id }));
});
adminNotificationsRouter.post('/read', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).max(200).optional() }).parse(req.body ?? {});
  await markRead({ type: 'staff', id: req.admin!.id }, ids);
  res.json({ ok: true });
});
