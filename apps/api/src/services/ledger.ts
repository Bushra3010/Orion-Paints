import { config } from '../config.js';
import type { Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';

export type LedgerType = 'order' | 'order_cancel' | 'order_revision' | 'payment' | 'credit_note' | 'adjustment';

/** How a dealer's dues were cleared: credit note, rebate, UPI / bank transfer (or cheque), cash discount. */
export const PAYMENT_MODES = ['cn', 'rebate', 'bank', 'cd'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  cn: 'CN adjustment',
  rebate: 'Rebate',
  bank: 'UPI / bank transfer',
  cd: 'Cash discount (CD)',
};

/**
 * Posts one party-ledger entry, settles bills and re-derives the dealer's available credit from the ledger, so
 * credit_available can never drift from credit_limit - outstanding. Call inside a transaction holding the
 * dealer row lock. A credit (negative amount) given `applyToOrderId` clears that bill first; anything left
 * over, and every other unallocated credit, clears the oldest open bills (Tally-style FIFO).
 */
export async function postLedger(
  q: Queryable,
  e: {
    dealerId: string; type: LedgerType; amount: number; referenceId?: string | null; referenceNo?: string | null; description: string;
    createdBy?: string | null; paymentMode?: PaymentMode | null; applyToOrderId?: string | null;
  },
): Promise<string> {
  const { rows } = await q.query(
    `INSERT INTO dealer_ledger_entries (dealer_id, entry_type, amount, reference_id, reference_no, description, created_by, payment_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [e.dealerId, e.type, e.amount, e.referenceId ?? null, e.referenceNo ?? null, e.description, e.createdBy ?? null, e.paymentMode ?? null],
  );
  const entryId: string = rows[0].id;
  if (e.applyToOrderId && e.amount < 0) {
    const b = await q.query(
      `SELECT o.grand_total - COALESCE((SELECT SUM(amount) FROM dealer_bill_allocations WHERE order_id = o.id), 0) AS due
       FROM factory_orders o WHERE o.id = $1 AND o.dealer_id = $2 AND o.status <> 'cancelled'`,
      [e.applyToOrderId, e.dealerId],
    );
    if (!b.rows[0]) throw new HttpError(404, 'bill_not_found', 'That bill does not belong to this dealer or was cancelled');
    const take = Math.min(-e.amount, Number(b.rows[0].due));
    if (take > 0) {
      await q.query(`INSERT INTO dealer_bill_allocations (ledger_entry_id, order_id, amount) VALUES ($1,$2,$3)`, [entryId, e.applyToOrderId, take]);
    }
  }
  await settleBills(q, e.dealerId);
  await recomputeCredit(q, e.dealerId);
  return entryId;
}

/** Applies all unallocated credits to open bills, oldest first (see settle_dealer_bills in migration 008). */
export async function settleBills(q: Queryable, dealerId: string): Promise<void> {
  await q.query(`SELECT settle_dealer_bills($1)`, [dealerId]);
}

/**
 * Frees what was allocated to a bill when it is cancelled or its amount drops below what was already cleared, so
 * that money goes back on account and settles the next bills. Call before posting the change.
 */
export async function releaseBillAllocations(q: Queryable, orderId: string, onlyIfAbove?: number): Promise<void> {
  if (onlyIfAbove !== undefined) {
    const { rows } = await q.query(`SELECT COALESCE(SUM(amount), 0) AS paid FROM dealer_bill_allocations WHERE order_id = $1`, [orderId]);
    if (Number(rows[0].paid) <= onlyIfAbove) return;
  }
  await q.query(`DELETE FROM dealer_bill_allocations WHERE order_id = $1`, [orderId]);
}

export async function recomputeCredit(q: Queryable, dealerId: string): Promise<void> {
  await q.query(
    `UPDATE dealers SET credit_available = credit_limit -
       COALESCE((SELECT SUM(amount) FROM dealer_ledger_entries WHERE dealer_id = $1), 0)
     WHERE id = $1`,
    [dealerId],
  );
}

/** Bill-wise statement: every non-cancelled order with what was cleared and what is still due, oldest first. */
export async function billStatement(q: Queryable, dealerId: string) {
  const [bills, onAccount] = await Promise.all([
    q.query(
      `SELECT o.id, o.order_number AS "orderNumber", o.created_at AS "billDate", o.status, o.grand_total AS amount,
              COALESCE(a.paid, 0) AS paid, o.grand_total - COALESCE(a.paid, 0) AS due,
              ((NOW() AT TIME ZONE $2)::date - (o.created_at AT TIME ZONE $2)::date) AS "ageDays"
       FROM factory_orders o
       LEFT JOIN (SELECT order_id, SUM(amount) AS paid FROM dealer_bill_allocations GROUP BY order_id) a ON a.order_id = o.id
       WHERE o.dealer_id = $1 AND o.status <> 'cancelled'
       ORDER BY o.created_at, o.id`,
      [dealerId, config.timezone],
    ),
    q.query(
      `SELECT COALESCE(SUM(-e.amount - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.ledger_entry_id = e.id), 0)), 0) AS v
       FROM dealer_ledger_entries e
       WHERE e.dealer_id = $1 AND e.amount < 0 AND e.entry_type IN ('payment', 'credit_note', 'adjustment')`,
      [dealerId],
    ),
  ]);
  const open = bills.rows.filter((b) => Number(b.due) > 0);
  return {
    openBills: open,
    settledBills: bills.rows.filter((b) => Number(b.due) <= 0).slice(-20).reverse(),
    totalDue: Math.round(open.reduce((s, b) => s + Number(b.due), 0) * 100) / 100,
    onAccount: Math.round(Number(onAccount.rows[0].v) * 100) / 100,
  };
}

/** Party-ledger lines, newest first, with the running balance and which bills each credit cleared. */
export async function ledgerEntries(q: Queryable, dealerId: string, limit = 200) {
  const { rows } = await q.query(
    `SELECT e.id, e.entry_type AS type, e.amount, e.reference_no AS "referenceNo", e.description, e.created_at AS "createdAt",
            e.payment_mode AS "paymentMode", SUM(e.amount) OVER (ORDER BY e.created_at, e.id) AS "runningBalance",
            (SELECT json_agg(json_build_object('orderNumber', o.order_number, 'amount', a.amount) ORDER BY o.created_at)
               FROM dealer_bill_allocations a JOIN factory_orders o ON o.id = a.order_id WHERE a.ledger_entry_id = e.id) AS "settledBills"
     FROM dealer_ledger_entries e WHERE e.dealer_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT $2`,
    [dealerId, limit],
  );
  return rows;
}
