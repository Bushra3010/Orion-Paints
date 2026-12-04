-- Payment modes with bill-wise settlement (Tally style), and back-orders for partly fulfilled factory orders.

-- 1. Ledger: payment mode on receipts, and an order_revision entry when part of an order moves to a back-order.
ALTER TABLE dealer_ledger_entries DROP CONSTRAINT IF EXISTS dealer_ledger_entries_entry_type_check;
ALTER TABLE dealer_ledger_entries ADD CONSTRAINT dealer_ledger_entries_entry_type_check
  CHECK (entry_type IN ('order', 'order_cancel', 'order_revision', 'payment', 'credit_note', 'adjustment'));
-- cn = credit note adjustment, rebate, bank = UPI / bank transfer / cheque, cd = cash discount.
ALTER TABLE dealer_ledger_entries ADD COLUMN payment_mode VARCHAR(20) CHECK (payment_mode IN ('cn', 'rebate', 'bank', 'cd'));
UPDATE dealer_ledger_entries SET payment_mode = 'bank' WHERE entry_type = 'payment';

-- 2. Bill-wise settlement: which credit (payment, credit note, credit adjustment) cleared how much of which bill.
-- A bill is a non-cancelled factory order; its due = grand_total - SUM(allocations).
CREATE TABLE dealer_bill_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ledger_entry_id UUID NOT NULL REFERENCES dealer_ledger_entries(id),
  order_id UUID NOT NULL REFERENCES factory_orders(id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_bill_alloc_order ON dealer_bill_allocations(order_id);
CREATE INDEX idx_bill_alloc_entry ON dealer_bill_allocations(ledger_entry_id);

-- Applies every credit's unallocated balance to the dealer's open bills, oldest bill first (FIFO), oldest credit
-- first. Whatever is left after all bills are cleared stays "on account" and is applied to the next bill.
-- Callers hold the dealer row lock (SELECT ... FOR UPDATE) so two settlements never race.
CREATE OR REPLACE FUNCTION settle_dealer_bills(p_dealer UUID) RETURNS void AS $$
DECLARE
  cr RECORD;
  bill RECORD;
  left_amt NUMERIC(14,2);
  take NUMERIC(14,2);
BEGIN
  FOR cr IN
    SELECT e.id, -e.amount - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.ledger_entry_id = e.id), 0) AS free
    FROM dealer_ledger_entries e
    WHERE e.dealer_id = p_dealer AND e.amount < 0 AND e.entry_type IN ('payment', 'credit_note', 'adjustment')
    ORDER BY e.created_at, e.id
  LOOP
    left_amt := cr.free;
    CONTINUE WHEN left_amt <= 0;
    FOR bill IN
      SELECT o.id, o.grand_total - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.order_id = o.id), 0) AS due
      FROM factory_orders o
      WHERE o.dealer_id = p_dealer AND o.status <> 'cancelled'
      ORDER BY o.created_at, o.id
    LOOP
      EXIT WHEN left_amt <= 0;
      CONTINUE WHEN bill.due <= 0;
      take := LEAST(left_amt, bill.due);
      INSERT INTO dealer_bill_allocations (ledger_entry_id, order_id, amount) VALUES (cr.id, bill.id, take);
      left_amt := left_amt - take;
    END LOOP;
  END LOOP;
END
$$ LANGUAGE plpgsql;

-- Settle existing history so every dealer starts with correct bill-wise dues.
SELECT settle_dealer_bills(id) FROM dealers;

-- 3. Back-orders: HQ fulfils what it can now; the rest becomes a linked order waiting for stock.
ALTER TYPE factory_order_status ADD VALUE IF NOT EXISTS 'backorder';
ALTER TABLE factory_orders
  ADD COLUMN backorder_of UUID REFERENCES factory_orders(id),
  ADD COLUMN revision_note TEXT,
  ADD COLUMN released_at TIMESTAMPTZ;
CREATE INDEX idx_factory_orders_backorder_of ON factory_orders(backorder_of) WHERE backorder_of IS NOT NULL;
