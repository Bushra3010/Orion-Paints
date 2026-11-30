-- 1. ENUMS
CREATE TYPE account_status AS ENUM ('active', 'hold', 'archived');
CREATE TYPE kyc_status AS ENUM ('verified', 'pending', 'rejected');
CREATE TYPE qr_batch_status AS ENUM ('active', 'paused', 'blocked');
CREATE TYPE qr_code_status AS ENUM ('active', 'redeemed', 'blocked');
CREATE TYPE scan_status AS ENUM ('valid', 'rejected', 'flagged');
CREATE TYPE cn_status AS ENUM ('draft', 'under_verification', 'approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'disputed', 'closed');
CREATE TYPE kawach_status AS ENUM ('active', 'pending_submission', 'submitted_to_insurer', 'warning', 'expired');
CREATE TYPE factory_order_status AS ENUM ('submitted', 'processing', 'dispatched', 'delivered');
CREATE TYPE reward_order_status AS ENUM ('confirmed', 'processing', 'dispatched', 'delivered');

-- 2. INTERNAL STAFF & RBAC
CREATE TABLE internal_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  department VARCHAR(60) NOT NULL,
  role_name VARCHAR(80) NOT NULL,
  region VARCHAR(80) NOT NULL DEFAULT 'All India',
  approval_limit NUMERIC(12,2) NOT NULL DEFAULT 0,
  permissions JSONB NOT NULL,
  mfa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. DEALERS
CREATE TABLE dealers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(160) NOT NULL,
  contact_person VARCHAR(120) NOT NULL,
  phone VARCHAR(20) UNIQUE NOT NULL,
  email VARCHAR(160),
  region VARCHAR(80) NOT NULL,
  state VARCHAR(80) NOT NULL,
  city VARCHAR(80) NOT NULL,
  address TEXT,
  credit_limit NUMERIC(14,2) NOT NULL DEFAULT 500000,
  credit_available NUMERIC(14,2) NOT NULL DEFAULT 500000,
  status account_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. PAINTERS
CREATE TABLE painters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) UNIQUE NOT NULL,
  avatar_url TEXT,
  kyc_status kyc_status NOT NULL DEFAULT 'pending',
  kyc_doc_type VARCHAR(40),
  kyc_doc_number VARCHAR(60),
  kyc_doc_url TEXT,
  status account_status NOT NULL DEFAULT 'active',
  mapped_dealer_id UUID REFERENCES dealers(id),
  region VARCHAR(80) NOT NULL,
  city VARCHAR(80) NOT NULL,
  reward_points INTEGER NOT NULL DEFAULT 0 CHECK (reward_points >= 0),
  lifetime_cash_earned NUMERIC(14,2) NOT NULL DEFAULT 0,
  nominee_name VARCHAR(120),
  nominee_relation VARCHAR(60),
  nominee_phone VARCHAR(20),
  preferred_language VARCHAR(5) NOT NULL DEFAULT 'hi',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. PRODUCTS & SKUS
CREATE TABLE products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(180) NOT NULL,
  category VARCHAR(80) NOT NULL,
  pack_size VARCHAR(40) NOT NULL,
  unit VARCHAR(20) NOT NULL,
  pack_volume_litres NUMERIC(8,2) NOT NULL DEFAULT 20,
  mrp NUMERIC(10,2) NOT NULL,
  dealer_price NUMERIC(10,2) NOT NULL,
  default_cash_value NUMERIC(10,2) NOT NULL,
  default_points_value INTEGER NOT NULL,
  eligible_loyalty BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  color_swatch VARCHAR(20) DEFAULT '#FFB703',
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. QR BATCHES & INDIVIDUAL ENCRYPTED QR CODES
CREATE TABLE qr_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_number VARCHAR(60) UNIQUE NOT NULL,
  product_id UUID NOT NULL REFERENCES products(id),
  total_qr_count INTEGER NOT NULL CHECK (total_qr_count > 0),
  redeemed_count INTEGER NOT NULL DEFAULT 0,
  cash_value_per_qr NUMERIC(10,2) NOT NULL,
  points_per_qr INTEGER NOT NULL,
  mfg_date DATE NOT NULL,
  exp_date DATE NOT NULL,
  region VARCHAR(100) NOT NULL,
  dealer_channel VARCHAR(80) DEFAULT 'Authorized Retailers',
  campaign VARCHAR(120),
  prefix VARCHAR(30) NOT NULL,
  status qr_batch_status NOT NULL DEFAULT 'active',
  notes TEXT,
  created_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE qr_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES qr_batches(id),
  serial_number VARCHAR(80) UNIQUE NOT NULL,
  encrypted_token VARCHAR(128) UNIQUE NOT NULL,
  product_id UUID NOT NULL REFERENCES products(id),
  cash_value NUMERIC(10,2) NOT NULL,
  points INTEGER NOT NULL,
  status qr_code_status NOT NULL DEFAULT 'active',
  redeemed_at TIMESTAMPTZ,
  redeemed_by_painter_id UUID REFERENCES painters(id),
  redeemed_by_dealer_id UUID REFERENCES dealers(id)
);
CREATE INDEX idx_qr_codes_token ON qr_codes(encrypted_token);
CREATE INDEX idx_qr_codes_batch_status ON qr_codes(batch_id, status);

-- 7. QR SCANS & WALLET LEDGER
CREATE TABLE qr_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  qr_code_id UUID REFERENCES qr_codes(id),
  qr_serial VARCHAR(80) NOT NULL,
  painter_id UUID REFERENCES painters(id),
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  cash_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
  points_earned INTEGER NOT NULL DEFAULT 0,
  status scan_status NOT NULL,
  rejection_reason TEXT,
  device_fingerprint VARCHAR(120),
  latitude NUMERIC(10,7),
  longitude NUMERIC(10,7),
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_scans_dealer_date ON qr_scans(dealer_id, scanned_at);
CREATE INDEX idx_scans_painter_date ON qr_scans(painter_id, scanned_at);

CREATE TABLE wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  painter_id UUID NOT NULL REFERENCES painters(id),
  type VARCHAR(40) NOT NULL, -- 'qr_scan' | 'life_store_redeem' | 'kawach_renewal' | 'admin_bonus'
  points_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reference_id UUID,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. MONTHLY PARTY CREDIT NOTES
CREATE TABLE dealer_credit_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cn_number VARCHAR(50) UNIQUE NOT NULL,
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  reconciliation_month VARCHAR(30) NOT NULL, -- e.g. '2026-10'
  total_scans INTEGER NOT NULL DEFAULT 0,
  valid_scans INTEGER NOT NULL DEFAULT 0,
  rejected_scans INTEGER NOT NULL DEFAULT 0,
  total_coupon_cash_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  adjustments NUMERIC(12,2) NOT NULL DEFAULT 0,
  approved_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  status cn_status NOT NULL DEFAULT 'draft',
  tally_export_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  tally_voucher_ref VARCHAR(80),
  approved_by UUID REFERENCES internal_users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(dealer_id, reconciliation_month)
);

-- 9. FACTORY ORDERS & LIFE STORE E-COMMERCE
CREATE TABLE factory_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(50) UNIQUE NOT NULL,
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  subtotal NUMERIC(14,2) NOT NULL,
  tax_gst NUMERIC(12,2) NOT NULL,
  freight NUMERIC(10,2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(14,2) NOT NULL,
  payment_terms VARCHAR(60) NOT NULL,
  delivery_address TEXT NOT NULL,
  status factory_order_status NOT NULL DEFAULT 'submitted',
  dispatch_docket VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE factory_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES factory_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10,2) NOT NULL
);

CREATE TABLE life_store_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  category VARCHAR(60) NOT NULL,
  points_price INTEGER NOT NULL CHECK (points_price > 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  tag VARCHAR(40),
  image_url TEXT,
  description TEXT,
  specifications JSONB DEFAULT '[]',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reward_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(50) UNIQUE NOT NULL,
  painter_id UUID NOT NULL REFERENCES painters(id),
  total_points INTEGER NOT NULL,
  shipping_address TEXT NOT NULL,
  status reward_order_status NOT NULL DEFAULT 'confirmed',
  tracking_number VARCHAR(80),
  carrier VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reward_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reward_order_id UUID NOT NULL REFERENCES reward_orders(id) ON DELETE CASCADE,
  life_store_product_id UUID NOT NULL REFERENCES life_store_products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  points_price INTEGER NOT NULL
);

-- 10. ORION SURAKSHA KAWACH (INSURANCE)
CREATE TABLE kawach_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1,
  annual_points_cost INTEGER NOT NULL DEFAULT 500,
  coverage_amount NUMERIC(12,2) NOT NULL DEFAULT 500000,
  updated_by UUID REFERENCES internal_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kawach_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  painter_id UUID NOT NULL REFERENCES painters(id),
  card_member_id VARCHAR(60),
  policy_number VARCHAR(60),
  coverage_amount NUMERIC(12,2) NOT NULL DEFAULT 500000,
  annual_points_cost INTEGER NOT NULL,
  status kawach_status NOT NULL DEFAULT 'pending_submission',
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  nominee_snapshot JSONB NOT NULL,
  policy_document_name VARCHAR(200),
  policy_document_url TEXT,
  request_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  forwarded_date TIMESTAMPTZ,
  issued_date DATE,
  expiry_date DATE,
  uploaded_by UUID REFERENCES internal_users(id)
);

-- 11. FRAUD ALERTS & IMMUTABLE AUDIT LOGS
CREATE TABLE fraud_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type VARCHAR(40) NOT NULL,
  severity_num SMALLINT NOT NULL CHECK (severity_num BETWEEN 0 AND 100),
  target_entity VARCHAR(120) NOT NULL,
  dealer_id UUID REFERENCES dealers(id),
  painter_id UUID REFERENCES painters(id),
  details TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'investigating',
  resolved_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID NOT NULL,
  actor_role VARCHAR(30) NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(50) NOT NULL,
  entity_id VARCHAR(80),
  metadata JSONB,
  ip_address INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
