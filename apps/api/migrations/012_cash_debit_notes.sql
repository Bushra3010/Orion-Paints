-- Cash as a payment mode, and Debit Notes (DN) on the party ledger.
-- A DN charges the dealer extra (e.g. additional material sent with an existing bill). Linked to a bill, it raises
-- that bill's amount and due; unlinked, it is a due item of its own. Either way it settles bill-wise like a bill.

ALTER TABLE dealer_ledger_entries DROP CONSTRAINT IF EXISTS dealer_ledger_entries_payment_mode_check;
ALTER TABLE dealer_ledger_entries ADD CONSTRAINT dealer_ledger_entries_payment_mode_check
  CHECK (payment_mode IN ('cn', 'rebate', 'bank', 'cd', 'cash'));

ALTER TABLE dealer_ledger_entries DROP CONSTRAINT IF EXISTS dealer_ledger_entries_entry_type_check;
ALTER TABLE dealer_ledger_entries ADD CONSTRAINT dealer_ledger_entries_entry_type_check
  CHECK (entry_type IN ('order', 'order_cancel', 'order_revision', 'payment', 'credit_note', 'adjustment', 'debit_note'));

-- The bill a DN belongs to (NULL = stand-alone DN).
ALTER TABLE dealer_ledger_entries ADD COLUMN linked_order_id UUID REFERENCES factory_orders(id);
CREATE INDEX idx_ledger_linked_order ON dealer_ledger_entries(linked_order_id) WHERE linked_order_id IS NOT NULL;

-- Allocations can now clear a stand-alone DN as well as an order bill.
ALTER TABLE dealer_bill_allocations ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE dealer_bill_allocations ADD COLUMN debit_entry_id UUID REFERENCES dealer_ledger_entries(id);
ALTER TABLE dealer_bill_allocations ADD CONSTRAINT dealer_bill_allocations_one_target
  CHECK ((order_id IS NULL) <> (debit_entry_id IS NULL));
CREATE INDEX idx_bill_alloc_debit ON dealer_bill_allocations(debit_entry_id) WHERE debit_entry_id IS NOT NULL;

-- Open items of a dealer, oldest first: order bills (grand total + linked DNs) and stand-alone DNs.
CREATE OR REPLACE FUNCTION dealer_bill_items(p_dealer UUID)
RETURNS TABLE (order_id UUID, debit_entry_id UUID, bill_date TIMESTAMPTZ, amount NUMERIC, due NUMERIC) AS $$
  SELECT o.id, NULL::uuid, o.created_at,
         o.grand_total + COALESCE((SELECT SUM(d.amount) FROM dealer_ledger_entries d
                                   WHERE d.entry_type = 'debit_note' AND d.linked_order_id = o.id), 0),
         o.grand_total + COALESCE((SELECT SUM(d.amount) FROM dealer_ledger_entries d
                                   WHERE d.entry_type = 'debit_note' AND d.linked_order_id = o.id), 0)
           - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.order_id = o.id), 0)
  FROM factory_orders o
  WHERE o.dealer_id = p_dealer AND o.status <> 'cancelled'
  UNION ALL
  SELECT NULL::uuid, e.id, e.created_at, e.amount,
         e.amount - COALESCE((SELECT SUM(a.amount) FROM dealer_bill_allocations a WHERE a.debit_entry_id = e.id), 0)
  FROM dealer_ledger_entries e
  WHERE e.dealer_id = p_dealer AND e.entry_type = 'debit_note' AND e.linked_order_id IS NULL
$$ LANGUAGE sql STABLE;

-- Same FIFO as migration 008, over order bills and stand-alone DNs.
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
    FOR bill IN SELECT * FROM dealer_bill_items(p_dealer) b ORDER BY b.bill_date, b.order_id NULLS LAST, b.debit_entry_id
    LOOP
      EXIT WHEN left_amt <= 0;
      CONTINUE WHEN bill.due <= 0;
      take := LEAST(left_amt, bill.due);
      INSERT INTO dealer_bill_allocations (ledger_entry_id, order_id, debit_entry_id, amount)
      VALUES (cr.id, bill.order_id, bill.debit_entry_id, take);
      left_amt := left_amt - take;
    END LOOP;
  END LOOP;
END
$$ LANGUAGE plpgsql;
