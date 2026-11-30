-- Phase 2: dealer operations, factory orders, party credit notes.

-- Orders can be cancelled before dispatch (credit is released).
ALTER TYPE factory_order_status ADD VALUE IF NOT EXISTS 'cancelled';

CREATE SEQUENCE factory_order_seq START 1001;

ALTER TABLE factory_orders
  ADD COLUMN carrier VARCHAR(80),
  ADD COLUMN cancel_reason TEXT,
  ADD COLUMN processing_at TIMESTAMPTZ,
  ADD COLUMN dispatched_at TIMESTAMPTZ,
  ADD COLUMN delivered_at TIMESTAMPTZ,
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN repeat_of UUID REFERENCES factory_orders(id);
CREATE INDEX idx_factory_orders_dealer_date ON factory_orders(dealer_id, created_at);
CREATE INDEX idx_factory_orders_status ON factory_orders(status, created_at);
CREATE INDEX idx_factory_order_items_order ON factory_order_items(order_id);

-- Maker-checker and audit trail for the month-end credit note workflow.
ALTER TABLE dealer_credit_notes
  ADD COLUMN adjustment_reason TEXT,
  ADD COLUMN dispute_reason TEXT,
  ADD COLUMN verified_by UUID REFERENCES internal_users(id),
  ADD COLUMN verified_at TIMESTAMPTZ,
  ADD COLUMN exported_at TIMESTAMPTZ,
  ADD COLUMN issued_at TIMESTAMPTZ,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX idx_cn_month ON dealer_credit_notes(reconciliation_month);

-- Dealer party ledger: positive = dealer owes Orion more (order), negative = credit (payment, CN, cancel).
-- dealers.credit_available is kept equal to credit_limit - SUM(amount).
CREATE TABLE dealer_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  entry_type VARCHAR(30) NOT NULL CHECK (entry_type IN ('order', 'order_cancel', 'payment', 'credit_note', 'adjustment')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount <> 0),
  reference_id UUID,
  reference_no VARCHAR(80),
  description TEXT NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_dealer_ledger_dealer ON dealer_ledger_entries(dealer_id, created_at);
-- One credit-note posting per CN, one cancel reversal per order.
CREATE UNIQUE INDEX uq_dealer_ledger_ref ON dealer_ledger_entries(entry_type, reference_id)
  WHERE entry_type IN ('order', 'order_cancel', 'credit_note');
