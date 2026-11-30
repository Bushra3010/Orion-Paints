-- Phase 4: fraud & risk center, staff RBAC administration, backups, dealer-side painter KYC documents.

-- Fraud alert case handling.
ALTER TABLE fraud_alerts
  ADD COLUMN resolution VARCHAR(20) CHECK (resolution IN ('resolved', 'dismissed', 'blocked')),
  ADD COLUMN action_taken TEXT,
  ADD COLUMN notes TEXT,
  ADD COLUMN resolved_at TIMESTAMPTZ,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE fraud_alerts ADD CONSTRAINT fraud_status_known CHECK (status IN ('investigating', 'resolved', 'dismissed'));
CREATE INDEX idx_fraud_status_date ON fraud_alerts(status, created_at DESC);
CREATE INDEX idx_fraud_dealer ON fraud_alerts(dealer_id);

-- Staff accounts: who created them, sign-in tracking, forced password change after an admin reset.
ALTER TABLE internal_users
  ADD COLUMN created_by UUID REFERENCES internal_users(id),
  ADD COLUMN last_login_at TIMESTAMPTZ,
  ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE internal_users ADD CONSTRAINT staff_status_known CHECK (status IN ('active', 'disabled'));

-- Modules added in Phase 4 (fraud, analytics, audit, staff): existing Super Admins get them in full.
UPDATE internal_users
SET permissions = permissions || '{"fraud":{"view":true,"edit":true,"approve":true,"export":true},
                                    "analytics":{"view":true,"edit":true,"approve":true,"export":true},
                                    "audit":{"view":true,"edit":true,"approve":true,"export":true},
                                    "staff":{"view":true,"edit":true,"approve":true,"export":true}}'::jsonb
WHERE role_name = 'Super Admin';

-- Audit log viewer filters.
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, created_at DESC);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);

-- Nightly backup runs, written by deploy/backup.sh after it restores and checks each dump.
CREATE TABLE backup_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  file_name TEXT NOT NULL,
  size_bytes BIGINT,
  status VARCHAR(10) NOT NULL CHECK (status IN ('ok', 'failed')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  table_counts JSONB,
  message TEXT,
  host VARCHAR(120)
);
CREATE INDEX idx_backup_runs_date ON backup_runs(finished_at DESC);

-- KYC document photo/PDF uploaded by the dealer (private file, served only to HQ staff).
ALTER TABLE painters
  ADD COLUMN kyc_doc_path TEXT,
  ADD COLUMN kyc_doc_uploaded_at TIMESTAMPTZ,
  ADD COLUMN created_by_dealer UUID REFERENCES dealers(id);
