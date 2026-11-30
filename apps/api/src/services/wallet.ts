import type { Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';

export type WalletType =
  | 'qr_scan'
  | 'life_store_redeem'
  | 'life_store_refund'
  | 'kawach_renewal'
  | 'kawach_refund'
  | 'admin_bonus'
  | 'admin_adjustment';

/**
 * Moves reward points and writes the matching statement line. The balance check and the update are
 * one statement, so concurrent spends cannot take the wallet below zero. Call inside a transaction.
 */
export async function movePoints(
  q: Queryable,
  e: { painterId: string; delta: number; type: WalletType; referenceId?: string | null; description: string },
): Promise<number> {
  const { rows } = await q.query(
    `UPDATE painters SET reward_points = reward_points + $2
     WHERE id = $1 AND reward_points + $2 >= 0
     RETURNING reward_points`,
    [e.painterId, e.delta],
  );
  if (!rows[0]) {
    const cur = await q.query(`SELECT reward_points FROM painters WHERE id = $1`, [e.painterId]);
    if (!cur.rows[0]) throw new HttpError(404, 'not_found', 'Painter not found');
    const balance = cur.rows[0].reward_points as number;
    throw new HttpError(422, 'insufficient_points', 'Not enough reward points', {
      balance,
      required: -e.delta,
      shortfall: -e.delta - balance,
    });
  }
  const balanceAfter = rows[0].reward_points as number;
  await q.query(
    `INSERT INTO wallet_transactions (painter_id, type, points_delta, balance_after, reference_id, description)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [e.painterId, e.type, e.delta, balanceAfter, e.referenceId ?? null, e.description],
  );
  return balanceAfter;
}
