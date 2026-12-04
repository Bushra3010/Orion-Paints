import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { IMAGE_TYPES, PUBLIC_IMAGE_RE, readStored } from '../lib/storage.js';
import {
  joinBlockers, painterSchemes, progressOf, SCHEME_COLUMNS, STATE_SQL, syncDealerApprovals,
} from '../services/schemes.js';

/** Scheme banner images (public, like Life Store photos): `GET /api/v1/schemes/images/:file`. */
export const schemesPublicRouter = Router();

schemesPublicRouter.get('/images/:file', async (req, res) => {
  const file = req.params.file;
  if (!PUBLIC_IMAGE_RE.test(file)) throw new HttpError(404, 'not_found', 'Image not found');
  const data = await readStored(`public/schemes/${file}`);
  res.setHeader('Content-Type', IMAGE_TYPES[file.slice(file.lastIndexOf('.'))]);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // file names are random and never reused
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.send(data);
});

/* ------------------------------------------------------------------ dealer ------------------------------------------------------------------ */

/** Dealer app: schemes HQ published to this dealer, awaiting a decision or already decided. Mounted at /api/v1/dealer/schemes. */
export const dealerSchemesRouter = Router();

const DEALER_SELECT = `
  SELECT ${SCHEME_COLUMNS}, a.status AS decision, a.note, a.decided_at AS "decidedAt", a.created_at AS "receivedAt",
         (SELECT COUNT(*) FROM scheme_participants sp JOIN painters p ON p.id = sp.painter_id
          WHERE sp.scheme_id = s.id AND p.mapped_dealer_id = a.dealer_id)::int AS "paintersJoined"
  FROM scheme_dealer_approvals a JOIN schemes s ON s.id = a.scheme_id
  WHERE a.dealer_id = $1 AND s.status <> 'draft'`;

async function dealerScheme(dealerId: string, schemeId: string) {
  const { rows } = await pool.query(`${DEALER_SELECT} AND s.id = $2`, [dealerId, schemeId]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Scheme not found');
  return rows[0];
}

dealerSchemesRouter.get('/', async (req, res) => {
  const dealerId = req.dealer!.id;
  await syncDealerApprovals({ dealerId });
  const [list, mapped] = await Promise.all([
    pool.query(`${DEALER_SELECT} ORDER BY COALESCE(a.decided_at, a.created_at) DESC, s.start_date DESC`, [dealerId]),
    pool.query(`SELECT COUNT(*)::int AS n FROM painters WHERE mapped_dealer_id = $1 AND status <> 'archived'`, [dealerId]),
  ]);
  const pending = list.rows.filter((s) => s.decision === 'pending' && s.state !== 'ended');
  const decided = list.rows.filter((s) => !(s.decision === 'pending' && s.state !== 'ended'));
  res.json({ pending, decided, pendingCount: pending.length, paintersMapped: mapped.rows[0].n });
});

dealerSchemesRouter.get('/:id', async (req, res) => {
  const schemeId = z.string().uuid().parse(req.params.id);
  await syncDealerApprovals({ dealerId: req.dealer!.id, schemeId });
  res.json({ scheme: await dealerScheme(req.dealer!.id, schemeId) });
});

const decide = (decision: 'approved' | 'declined') => async (req: import('express').Request, res: import('express').Response) => {
  const schemeId = z.string().uuid().parse(req.params.id);
  const body = z.object({ note: z.string().trim().max(500).nullish().transform((v) => v || null) }).parse(req.body ?? {});
  const dealerId = req.dealer!.id;
  await syncDealerApprovals({ dealerId, schemeId });
  const { rows } = await pool.query(
    `SELECT a.status, ${STATE_SQL} AS state FROM scheme_dealer_approvals a JOIN schemes s ON s.id = a.scheme_id
     WHERE a.scheme_id = $1 AND a.dealer_id = $2 AND s.status <> 'draft'`,
    [schemeId, dealerId],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Scheme not found');
  if (rows[0].state === 'ended') throw new HttpError(409, 'scheme_ended', 'This scheme has ended');
  // A dealer can change their mind while the scheme runs: declining later hides it from their painters again.
  await pool.query(
    `UPDATE scheme_dealer_approvals SET status = $3, note = $4, decided_at = NOW() WHERE scheme_id = $1 AND dealer_id = $2`,
    [schemeId, dealerId, decision, body.note],
  );
  await audit({ actorId: dealerId, actorRole: 'dealer', action: decision === 'approved' ? 'scheme.dealer_approve' : 'scheme.dealer_decline',
    entityType: 'scheme', entityId: schemeId, ip: req.ip ?? null, metadata: { from: rows[0].status, note: body.note } });
  res.json({ scheme: await dealerScheme(dealerId, schemeId) });
};
dealerSchemesRouter.post('/:id/approve', decide('approved'));
dealerSchemesRouter.post('/:id/decline', decide('declined'));

/* ------------------------------------------------------------------ painter ----------------------------------------------------------------- */

/** Painter app: schemes their mapped dealer approved, with join and progress. Mounted at /api/v1/painter/schemes. */
export const painterSchemesRouter = Router();

interface SchemeRow { state: string; minKycVerified: boolean; targetValue: number; targetMetric: string; progressValue: number; joinedAt: string | null; [k: string]: unknown }

function painterView(row: SchemeRow, painter: { status: string; kyc_status: string }) {
  const { progressValue, joinedAt, ...scheme } = row;
  const blockers = joinBlockers(scheme, painter);
  return {
    ...scheme,
    joined: Boolean(joinedAt),
    joinedAt: joinedAt ?? null,
    progress: progressOf(progressValue, scheme.targetValue, scheme.targetMetric),
    canJoin: !joinedAt && blockers.length === 0,
    blockers: joinedAt ? [] : blockers,
  };
}

painterSchemesRouter.get('/', async (req, res) => {
  const rows = await painterSchemes(req.painter!);
  const schemes = rows.map((r) => painterView(r, req.painter!));
  res.json({ schemes, activeCount: schemes.filter((s) => s.state !== 'ended').length });
});

painterSchemesRouter.get('/:id', async (req, res) => {
  const schemeId = z.string().uuid().parse(req.params.id);
  const [row] = await painterSchemes(req.painter!, schemeId);
  if (!row) throw new HttpError(404, 'not_found', 'Scheme not found');
  res.json({ scheme: painterView(row, req.painter!) });
});

painterSchemesRouter.post('/:id/join', async (req, res) => {
  const schemeId = z.string().uuid().parse(req.params.id);
  const painter = req.painter!;
  const [row] = await painterSchemes(painter, schemeId);
  // Not approved by the painter's dealer (or a draft) looks exactly like a scheme that does not exist.
  if (!row) throw new HttpError(404, 'not_found', 'Scheme not found');
  if (!row.joinedAt) {
    const blockers = joinBlockers(row, painter);
    if (blockers.length) throw new HttpError(409, blockers[0].code, blockers[0].message, { blockers });
    const r = await pool.query(`INSERT INTO scheme_participants (scheme_id, painter_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [schemeId, painter.id]);
    if (r.rowCount) {
      await audit({ actorId: painter.id, actorRole: 'painter', action: 'scheme.join', entityType: 'scheme', entityId: schemeId, ip: req.ip ?? null,
        metadata: { dealerId: painter.mapped_dealer_id } });
    }
  }
  const [after] = await painterSchemes(painter, schemeId);
  res.json({ scheme: painterView(after, painter) });
});
