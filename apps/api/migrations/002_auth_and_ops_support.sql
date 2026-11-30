-- Supporting objects the PRD implies but does not spell out in its DDL.

-- TOTP secret for HQ staff MFA (internal_users.mfa_enabled).
ALTER TABLE internal_users ADD COLUMN totp_secret TEXT;

-- Dealer shop coordinates, needed for the 50 km geo_mismatch fraud rule.
ALTER TABLE dealers ADD COLUMN latitude NUMERIC(10,7), ADD COLUMN longitude NUMERIC(10,7);

-- OTP login codes (hashed) and the 3-per-10-minutes send limit.
CREATE TABLE otp_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(20) NOT NULL,
  code_hash TEXT NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_otp_phone_created ON otp_codes(phone, created_at);

-- Refresh tokens (hashed) for the mobile app and admin portal.
CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL,
  subject_role VARCHAR(30) NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  device_id VARCHAR(120),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_subject ON refresh_tokens(subject_id);

-- Per-device scan rate limiting and velocity_spike detection.
CREATE INDEX idx_scans_device_date ON qr_scans(device_fingerprint, scanned_at);

-- Kawach settings is a single-row table.
ALTER TABLE kawach_settings ADD CONSTRAINT kawach_settings_singleton CHECK (id = 1);
INSERT INTO kawach_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Audit logs are append-only.
CREATE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
