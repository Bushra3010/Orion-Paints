-- Party credit notes are built per dealer per DAY (CN-YYYYMMDD-<dealer code>) instead of per month, and post to the
-- dealer's party ledger either after admin approval or automatically once the day is over (cn_settings).

ALTER TABLE dealer_credit_notes
  ADD COLUMN cn_date DATE,
  -- 'day' for daily CNs; 'month' for monthly CNs that were already in the workflow before this change.
  ADD COLUMN period_kind VARCHAR(10) NOT NULL DEFAULT 'day' CHECK (period_kind IN ('day', 'month')),
  -- When the CN was posted on the party ledger (approval or auto-post). Posting happens once only.
  ADD COLUMN posted_at TIMESTAMPTZ,
  ADD COLUMN auto_posted BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE dealer_credit_notes cn SET posted_at = COALESCE(cn.issued_at, cn.approved_at, NOW())
WHERE EXISTS (SELECT 1 FROM dealer_ledger_entries e WHERE e.entry_type = 'credit_note' AND e.reference_id = cn.id);

-- One CN per dealer per day from now on, so the old one-per-month rule goes before daily rows are added.
ALTER TABLE dealer_credit_notes DROP CONSTRAINT IF EXISTS dealer_credit_notes_dealer_id_reconciliation_month_key;

-- Monthly drafts nobody has touched yet are rebuilt as daily CNs from the scans behind them.
DELETE FROM dealer_credit_notes
WHERE status = 'draft' AND adjustments = 0 AND verified_by IS NULL AND posted_at IS NULL;

INSERT INTO dealer_credit_notes (cn_number, dealer_id, reconciliation_month, cn_date, period_kind, total_scans, valid_scans,
                                 rejected_scans, total_coupon_cash_value)
SELECT 'CN-' || to_char(s.day, 'YYYYMMDD') || '-' || d.code, s.dealer_id, to_char(s.day, 'YYYY-MM'), s.day, 'day',
       COUNT(*), COUNT(*) FILTER (WHERE s.status = 'valid'), COUNT(*) FILTER (WHERE s.status = 'rejected'),
       COALESCE(SUM(s.cash_paid) FILTER (WHERE s.status = 'valid'), 0)
FROM (SELECT dealer_id, status, cash_paid, (scanned_at AT TIME ZONE 'Asia/Kolkata')::date AS day FROM qr_scans) s
JOIN dealers d ON d.id = s.dealer_id
WHERE NOT EXISTS (
  SELECT 1 FROM dealer_credit_notes x WHERE x.dealer_id = s.dealer_id AND x.reconciliation_month = to_char(s.day, 'YYYY-MM')
)
GROUP BY s.dealer_id, d.code, s.day;

-- Monthly CNs already in the workflow stay monthly, dated to their month end.
UPDATE dealer_credit_notes
SET cn_date = (to_date(reconciliation_month || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date, period_kind = 'month'
WHERE cn_date IS NULL;

ALTER TABLE dealer_credit_notes ALTER COLUMN cn_date SET NOT NULL;
CREATE UNIQUE INDEX uq_cn_dealer_date ON dealer_credit_notes(dealer_id, cn_date);
CREATE INDEX idx_cn_date ON dealer_credit_notes(cn_date);

-- approval: a finished day's CN posts when an admin approves it (maker-checker and approval limits apply).
-- auto: every finished day's CN is approved and posted automatically (disputed CNs are left alone).
CREATE TABLE cn_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  posting_mode VARCHAR(20) NOT NULL DEFAULT 'approval' CHECK (posting_mode IN ('approval', 'auto')),
  updated_by UUID REFERENCES internal_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO cn_settings (id) VALUES (1);
