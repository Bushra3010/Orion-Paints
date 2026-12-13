import { pool, type Queryable } from '../db.js';

export type Recipient = { type: 'dealer' | 'staff'; id: string };

/** In-app notification: the dealer app's bell, or the HQ portal's for staff (e.g. a salesman's follow-ups). */
export async function notify(q: Queryable, to: Recipient, n: { kind: string; title: string; body: string; link?: string | null }) {
  await q.query(
    `INSERT INTO notifications (recipient_type, recipient_id, kind, title, body, link) VALUES ($1,$2,$3,$4,$5,$6)`,
    [to.type, to.id, n.kind, n.title, n.body, n.link ?? null],
  );
}

export async function listNotifications(to: Recipient, limit = 50) {
  const [items, unread] = await Promise.all([
    pool.query(
      `SELECT id, kind, title, body, link, read_at AS "readAt", created_at AS "createdAt"
       FROM notifications WHERE recipient_type = $1 AND recipient_id = $2 ORDER BY created_at DESC LIMIT $3`,
      [to.type, to.id, limit],
    ),
    pool.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE recipient_type = $1 AND recipient_id = $2 AND read_at IS NULL`, [to.type, to.id]),
  ]);
  return { notifications: items.rows, unread: unread.rows[0].n as number };
}

/** Marks the given notifications (or all when `ids` is omitted) as read. */
export async function markRead(to: Recipient, ids?: string[]) {
  await pool.query(
    `UPDATE notifications SET read_at = NOW()
     WHERE recipient_type = $1 AND recipient_id = $2 AND read_at IS NULL AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))`,
    [to.type, to.id, ids ?? null],
  );
}
