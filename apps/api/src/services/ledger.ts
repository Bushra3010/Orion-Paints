import { config } from '../config.js';
import type { Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';

export type LedgerType = 'order' | 'order_cancel' | 'order_revision' | 'payment' | 'credit_note' | 'adjustment' | 'debit_note';

/** How a dealer's dues were cleared: credit note, rebate, UPI / bank transfer (or cheque), cash, cash discount. */
export const PAYMENT_MODES = ['cn', 'rebate', 'bank', 'cash', 'cd'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  cn: 'CN adjustment',
  rebate: 'Rebate',
  bank: 'UPI / bank transfer',
  cash: 'Cash',
  cd: 'Cash discount (CD)',
};

/**
 * Posts one party-ledger entry, settles bills and re-derives the dealer's available credit from the ledger, so
 * credit_available can never drift from credit_limit - outstanding. Call inside a transaction holding the
 * dealer row lock. A credit (negative amount) given `applyToBillId` clears that bill first; anything left
 * over, and every other unallocated credit, clears the oldest open bills (Tally-style FIFO).
 */
export async function postLedger(
  q: Queryable,
  e: {
    dealerId: string; type: LedgerType; amount: number; referenceId?: string | null; referenceNo?: string | null; description: string;
    createdBy?: string | null; paymentMode?: PaymentMode | null;
    /** For a credit: the bill to clear first — an order id or a stand-alone debit note's entry id. */
    applyToBillId?: string | null;
    /** For a debit note: the order bill it belongs to (NULL = a due item of its own). */
    linkedOrderId?: string | null;
  },
): Promise<string> {
  const { rows } = await q.query(
    `INSERT INTO dealer_ledger_entries (dealer_id, entry_type, amount, reference_id, reference_no, description, created_by, payment_mode, linked_order_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [e.dealerId, e.type, e.amount, e.referenceId ?? null, e.referenceNo ?? null, e.description, e.createdBy ?? null, e.paymentMode ?? null,
      e.linkedOrderId ?? null],
  );
  const entryId: string = rows[0].id;
  if (e.applyToBillId && e.amount < 0) {
    const b = await q.query(`SELECT order_id, debit_entry_id, due FROM dealer_bill_items($1) WHERE order_id = $2 OR debit_entry_id = $2`, [e.dealerId, e.applyToBillId]);
    if (!b.rows[0]) throw new HttpError(404, 'bill_not_found', 'That bill does not belong to this dealer or was cancelled');
    const take = Math.min(-e.amount, Number(b.rows[0].due));
    if (take > 0) {
      await q.query(`INSERT INTO dealer_bill_allocations (ledger_entry_id, order_id, debit_entry_id, amount) VALUES ($1,$2,$3,$4)`,
        [entryId, b.rows[0].order_id, b.rows[0].debit_entry_id, take]);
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
    const { rows } = await q.query(
      `SELECT COALESCE((SELECT SUM(amount) FROM dealer_bill_allocations WHERE order_id = $1), 0) AS paid,
              COALESCE((SELECT SUM(amount) FROM dealer_ledger_entries WHERE entry_type = 'debit_note' AND linked_order_id = $1), 0) AS dn`,
      [orderId],
    );
    if (Number(rows[0].paid) <= onlyIfAbove + Number(rows[0].dn)) return;
  } else {
    // The bill is going away (cancelled): its debit notes stay owed as due items of their own.
    await q.query(`UPDATE dealer_ledger_entries SET linked_order_id = NULL WHERE entry_type = 'debit_note' AND linked_order_id = $1`, [orderId]);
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

/**
 * Bill-wise statement, oldest first: every non-cancelled order bill (its amount includes any debit notes linked to
 * it) and every stand-alone debit note, with what was cleared and what is still due.
 */
export async function billStatement(q: Queryable, dealerId: string) {
  const [bills, onAccount, terms] = await Promise.all([
    q.query(
      `SELECT COALESCE(b.order_id, b.debit_entry_id) AS id, CASE WHEN b.order_id IS NULL THEN 'debit_note' ELSE 'order' END AS kind,
              COALESCE(o.order_number, d.reference_no, 'DN') AS "orderNumber", b.bill_date AS "billDate", COALESCE(o.status::text, 'debit_note') AS status,
              b.amount, b.amount - b.due AS paid, b.due,
              COALESCE((SELECT SUM(x.amount) FROM dealer_ledger_entries x WHERE x.entry_type = 'debit_note' AND x.linked_order_id = o.id), 0) AS "debitNotes",
              d.description AS note, bn.note AS "billNote", bn.updated_at AS "billNoteUpdatedAt",
              ((NOW() AT TIME ZONE $2)::date - (b.bill_date AT TIME ZONE $2)::date) AS "ageDays",
              ((b.bill_date AT TIME ZONE $2)::date + dl.credit_days)::text AS "dueDate",
              ((NOW() AT TIME ZONE $2)::date - ((b.bill_date AT TIME ZONE $2)::date + dl.credit_days)) AS "overdueDays"
       FROM dealer_bill_items($1) b
       JOIN dealers dl ON dl.id = $1
       LEFT JOIN factory_orders o ON o.id = b.order_id
       LEFT JOIN dealer_ledger_entries d ON d.id = b.debit_entry_id
       LEFT JOIN dealer_bill_notes bn ON bn.bill_id = COALESCE(b.order_id, b.debit_entry_id)
       ORDER BY b.bill_date, b.order_id NULLS LAST, b.debit_entry_id`,
      [dealerId, config.timezone],
    ),
    q.query(
      `SELECT COALESCE(SUM(-e.amount - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.ledger_entry_id = e.id), 0)), 0) AS v
       FROM dealer_ledger_entries e
       WHERE e.dealer_id = $1 AND e.amount < 0 AND e.entry_type IN ('payment', 'credit_note', 'adjustment')`,
      [dealerId],
    ),
    q.query(`SELECT credit_days FROM dealers WHERE id = $1`, [dealerId]),
  ]);
  const open = bills.rows.filter((b) => Number(b.due) > 0);
  const overdue = open.filter((b) => b.overdueDays > 0);
  return {
    openBills: open,
    creditDays: (terms.rows[0]?.credit_days as number | undefined) ?? 60,
    overdueAmount: Math.round(overdue.reduce((s, b) => s + Number(b.due), 0) * 100) / 100,
    nextDueDate: open.filter((b) => b.overdueDays <= 0).map((b) => b.dueDate as string).sort()[0] ?? null,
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
            lo.order_number AS "linkedOrderNumber",
            (SELECT json_agg(json_build_object('orderNumber', COALESCE(o.order_number, dn.reference_no, 'DN'), 'amount', a.amount)
                             ORDER BY COALESCE(o.created_at, dn.created_at))
               FROM dealer_bill_allocations a LEFT JOIN factory_orders o ON o.id = a.order_id
               LEFT JOIN dealer_ledger_entries dn ON dn.id = a.debit_entry_id
               WHERE a.ledger_entry_id = e.id) AS "settledBills"
     FROM dealer_ledger_entries e LEFT JOIN factory_orders lo ON lo.id = e.linked_order_id WHERE e.dealer_id = $1 ORDER BY e.created_at DESC, e.id DESC LIMIT $2`,
    [dealerId, limit],
  );
  return rows;
}
