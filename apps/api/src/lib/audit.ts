import type { Request } from 'express';
import { pool, type Queryable } from '../db.js';

export interface AuditEntry {
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: unknown;
  ip?: string | null;
}

export async function audit(entry: AuditEntry, q: Queryable = pool): Promise<void> {
  await q.query(
    `INSERT INTO audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      entry.actorId,
      entry.actorRole,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.metadata === undefined ? null : JSON.stringify(entry.metadata),
      entry.ip ?? null,
    ],
  );
}

export function auditFromReq(req: Request, e: Omit<AuditEntry, 'actorId' | 'actorRole' | 'ip'>, q?: Queryable) {
  return audit({ ...e, actorId: req.auth!.sub, actorRole: req.auth!.role, ip: req.ip ?? null }, q);
}
