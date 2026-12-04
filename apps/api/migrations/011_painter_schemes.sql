-- Painter Schemes & Offers: HQ creates a scheme (trip, gift, tools…), publishes it to dealers, and each dealer
-- decides whether to run it for the painters mapped to them. Painters then opt in and track progress
-- (valid coupon scans in the scheme window, in litres or points) against the target.

CREATE TABLE schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(160) NOT NULL,
  description TEXT,
  reward_type VARCHAR(10) NOT NULL CHECK (reward_type IN ('trip', 'gift', 'tools', 'other')),
  reward_description VARCHAR(500) NOT NULL,
  -- Storage key of the uploaded banner (public/schemes/<uuid>.<ext>); NULL = the app shows a gradient by reward type.
  banner_key TEXT,
  target_metric VARCHAR(10) NOT NULL CHECK (target_metric IN ('litres', 'points')),
  target_value NUMERIC(12,2) NOT NULL CHECK (target_value > 0),
  -- NULL = every region; otherwise only dealers in these regions receive the scheme.
  eligible_regions TEXT[] CHECK (eligible_regions IS NULL OR cardinality(eligible_regions) > 0),
  -- When TRUE only KYC-verified painters can join.
  min_kyc_verified BOOLEAN NOT NULL DEFAULT FALSE,
  -- Inclusive Indian calendar dates (Asia/Kolkata).
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
  published_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_by UUID REFERENCES internal_users(id),
  updated_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT scheme_dates CHECK (end_date >= start_date)
);
CREATE INDEX idx_schemes_status ON schemes(status, end_date);

-- One row per (published scheme, eligible active dealer). Rows are created on publish and, for dealers added or
-- re-activated later, lazily whenever schemes are listed (services/schemes.ts syncDealerApprovals).
CREATE TABLE scheme_dealer_approvals (
  scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  note VARCHAR(500),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scheme_id, dealer_id)
);
CREATE INDEX idx_scheme_approvals_dealer ON scheme_dealer_approvals(dealer_id, status);

-- Painters who opted in.
CREATE TABLE scheme_participants (
  scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
  painter_id UUID NOT NULL REFERENCES painters(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scheme_id, painter_id)
);
CREATE INDEX idx_scheme_participants_painter ON scheme_participants(painter_id);

-- Progress reads a painter's valid scans by date.
CREATE INDEX IF NOT EXISTS idx_qr_scans_painter_date ON qr_scans(painter_id, scanned_at) WHERE status = 'valid';

-- New RBAC module: existing Super Admins get it in full.
UPDATE internal_users
SET permissions = permissions || '{"schemes":{"view":true,"edit":true,"approve":true,"export":true}}'::jsonb
WHERE role_name = 'Super Admin';
