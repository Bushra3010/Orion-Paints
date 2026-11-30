import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { csvRow } from '../lib/export.js';
import { requirePermission } from '../middleware/auth.js';

/** Audit log viewer: every sign-in, approval, block, export and money movement, newest first. Read-only by design. */
export const adminAuditRouter = Router();

const query = z.object({
  actor: z.string().trim().max(120).optional(),
  actorRole: z.enum(['admin', 'dealer', 'painter']).optional(),
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(50).optional(),
  entityId: z.string().trim().max(80).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});

const BASE = `
  FROM audit_logs a
  LEFT JOIN internal_users iu ON a.actor_role = 'admin' AND iu.id = a.actor_id
  LEFT JOIN dealers dl ON a.actor_role = 'dealer' AND dl.id = a.actor_id
  LEFT JOIN painters pt ON a.actor_role = 'painter' AND pt.id = a.actor_id`;
const ACTOR = `COALESCE(iu.name, dl.name, pt.name, a.actor_id::text)`;

function build(q: z.infer<typeof query>) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (q.actor) {
    const s = add(`%${q.actor}%`);
    where.push(`(${ACTOR} ILIKE ${s} OR iu.email ILIKE ${s} OR dl.code ILIKE ${s} OR pt.phone LIKE ${s})`);
  }
  if (q.actorRole) where.push(`a.actor_role = ${add(q.actorRole)}`);
  if (q.action) where.push(`a.action ILIKE ${add(`${q.action}%`)}`);
  if (q.entityType) where.push(`a.entity_type = ${add(q.entityType)}`);
  if (q.entityId) where.push(`a.entity_id = ${add(q.entityId)}`);
  if (q.from) where.push(`a.created_at >= (${add(q.from)}::date)::timestamp AT TIME ZONE '${config.timezone}'`);
  if (q.to) where.push(`a.created_at < ((${add(q.to)}::date + 1)::timestamp AT TIME ZONE '${config.timezone}')`);
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params, add };
}

const COLUMNS = `a.id, a.created_at AS "createdAt", a.actor_role AS "actorRole", a.actor_id AS "actorId", ${ACTOR} AS "actorName",
  a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.metadata, host(a.ip_address) AS ip`;

adminAuditRouter.get('/', requirePermission('audit', 'view'), async (req, res) => {
  const q = query.parse(req.query);
  const { where, params, add } = build(q);
  const count = await pool.query(`SELECT COUNT(*)::int AS n ${BASE} ${where}`, params);
  const list = await pool.query(
    `SELECT ${COLUMNS} ${BASE} ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT ${add(q.pageSize)} OFFSET ${add((q.page - 1) * q.pageSize)}`,
    params,
  );
  const facets = await pool.query(`SELECT DISTINCT split_part(action, '.', 1) AS area FROM audit_logs ORDER BY 1`);
  res.json({ entries: list.rows, total: count.rows[0].n, page: q.page, pageSize: q.pageSize, areas: facets.rows.map((r) => r.area) });
});

adminAuditRouter.get('/export', requirePermission('audit', 'export'), async (req, res) => {
  const q = query.parse(req.query);
  const { where, params } = build(q);
  const { rows } = await pool.query(`SELECT ${COLUMNS} ${BASE} ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT 50000`, params);
  const lines = [
    csvRow(['When (UTC)', 'Actor role', 'Actor', 'Actor ID', 'Action', 'Entity type', 'Entity ID', 'IP', 'Details']),
    ...rows.map((r) => csvRow([new Date(r.createdAt).toISOString(), r.actorRole, r.actorName, r.actorId, r.action, r.entityType, r.entityId ?? '', r.ip ?? '',
      r.metadata ? JSON.stringify(r.metadata) : ''])),
  ];
  await auditFromReq(req, { action: 'audit.export', entityType: 'audit_log', entityId: null, metadata: { filters: q, rows: rows.length } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-audit-log-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('﻿' + lines.join('\r\n') + '\r\n');
});

/** Nightly backup runs recorded by deploy/backup.sh (each dump is restored into a scratch database and checked). */
export const adminSystemRouter = Router();

adminSystemRouter.get('/backups', requirePermission('audit', 'view'), async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, started_at AS "startedAt", finished_at AS "finishedAt", file_name AS "fileName", size_bytes AS "sizeBytes",
            status, verified, table_counts AS "tableCounts", message, host
     FROM backup_runs ORDER BY finished_at DESC LIMIT 60`,
  );
  const lastOk = rows.find((r) => r.status === 'ok' && r.verified) ?? null;
  const hoursSince = lastOk ? (Date.now() - new Date(lastOk.finishedAt).getTime()) / 3_600_000 : null;
  res.json({
    runs: rows.map((r) => ({ ...r, sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes) })),
    lastVerified: lastOk ? { ...lastOk, sizeBytes: Number(lastOk.sizeBytes) } : null,
    // Daily cron at 02:00 IST: anything older than ~26 hours means last night's run did not complete.
    healthy: hoursSince !== null && hoursSince <= 26,
    hoursSinceLastVerified: hoursSince === null ? null : Math.round(hoursSince * 10) / 10,
  });
});
