-- Phase 3: painter app, reward wallet, Orion Life Store, Orion Suraksha Kawach.

-- Reward orders can be cancelled by HQ before dispatch; points and stock go back.
ALTER TYPE reward_order_status ADD VALUE IF NOT EXISTS 'cancelled';
-- Kawach applications HQ cannot take forward (e.g. insurer refused) are cancelled and the points refunded.
ALTER TYPE kawach_status ADD VALUE IF NOT EXISTS 'cancelled';

CREATE SEQUENCE reward_order_seq START 1001;

-- Life Store catalogue: rating shown in the app, soft removal for items that already have orders.
ALTER TABLE life_store_products
  ADD COLUMN rating NUMERIC(2,1) CHECK (rating BETWEEN 0 AND 5),
  ADD COLUMN archived_at TIMESTAMPTZ,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX idx_life_store_live ON life_store_products(category) WHERE active AND archived_at IS NULL;

ALTER TABLE reward_orders
  ADD COLUMN recipient_name VARCHAR(120),
  ADD COLUMN recipient_phone VARCHAR(20),
  ADD COLUMN pincode VARCHAR(10),
  ADD COLUMN cancel_reason TEXT,
  ADD COLUMN processing_at TIMESTAMPTZ,
  ADD COLUMN dispatched_at TIMESTAMPTZ,
  ADD COLUMN delivered_at TIMESTAMPTZ,
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN updated_by UUID REFERENCES internal_users(id);
CREATE INDEX idx_reward_orders_painter ON reward_orders(painter_id, created_at);
CREATE INDEX idx_reward_orders_status ON reward_orders(status, created_at);
CREATE INDEX idx_reward_order_items_order ON reward_order_items(reward_order_id);

-- Kawach: who forwarded / cancelled, the private file path of the policy PDF, renewal chain.
ALTER TABLE kawach_policies
  ADD COLUMN forwarded_by UUID REFERENCES internal_users(id),
  ADD COLUMN policy_document_path TEXT,
  ADD COLUMN policy_document_size INTEGER,
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancelled_by UUID REFERENCES internal_users(id),
  ADD COLUMN cancel_reason TEXT,
  ADD COLUMN renewal_of UUID REFERENCES kawach_policies(id),
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX idx_kawach_painter ON kawach_policies(painter_id, request_date);
CREATE INDEX idx_kawach_status ON kawach_policies(status, request_date);
-- At most one application in progress per painter (pending_submission or submitted_to_insurer).
CREATE UNIQUE INDEX uq_kawach_in_progress ON kawach_policies(painter_id)
  WHERE status IN ('pending_submission', 'submitted_to_insurer');
CREATE UNIQUE INDEX uq_kawach_card_member ON kawach_policies(card_member_id) WHERE card_member_id IS NOT NULL;
CREATE UNIQUE INDEX uq_kawach_policy_number ON kawach_policies(policy_number) WHERE policy_number IS NOT NULL;

ALTER TABLE kawach_settings ADD COLUMN helpline VARCHAR(30) NOT NULL DEFAULT '1800-102-ORION';

-- Painter wallet: one statement line per points movement; refunds point back at the original entry.
CREATE INDEX idx_wallet_painter_date ON wallet_transactions(painter_id, created_at);
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_type_known CHECK (type IN
  ('qr_scan', 'life_store_redeem', 'life_store_refund', 'kawach_renewal', 'kawach_refund', 'admin_bonus', 'admin_adjustment'));

-- Painter profile fields the app and the KYC desk need.
ALTER TABLE painters
  ADD COLUMN address TEXT,
  ADD COLUMN pincode VARCHAR(10),
  ADD COLUMN kyc_rejection_reason TEXT,
  ADD COLUMN kyc_verified_by UUID REFERENCES internal_users(id),
  ADD COLUMN kyc_verified_at TIMESTAMPTZ;
CREATE INDEX idx_painters_dealer ON painters(mapped_dealer_id);
