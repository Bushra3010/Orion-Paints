import type { Queryable } from '../db.js';

export type LedgerType = 'order' | 'order_cancel' | 'payment' | 'credit_note' | 'adjustment';

/**
 * Posts one party-ledger entry and re-derives the dealer's available credit from the ledger, so
 * credit_available can never drift from credit_limit - outstanding. Call inside a transaction.
 */
export async function postLedger(
  q: Queryable,
  e: { dealerId: string; type: LedgerType; amount: number; referenceId?: string | null; referenceNo?: string | null; description: string; createdBy?: string | null },
): Promise<void> {
  await q.query(
    `INSERT INTO dealer_ledger_entries (dealer_id, entry_type, amount, reference_id, reference_no, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [e.dealerId, e.type, e.amount, e.referenceId ?? null, e.referenceNo ?? null, e.description, e.createdBy ?? null],
  );
  await recomputeCredit(q, e.dealerId);
}

export async function recomputeCredit(q: Queryable, dealerId: string): Promise<void> {
  await q.query(
    `UPDATE dealers SET credit_available = credit_limit -
       COALESCE((SELECT SUM(amount) FROM dealer_ledger_entries WHERE dealer_id = $1), 0)
     WHERE id = $1`,
    [dealerId],
  );
}
