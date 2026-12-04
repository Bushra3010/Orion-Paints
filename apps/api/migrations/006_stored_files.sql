-- Uploaded files kept in PostgreSQL, for hosting without object storage (the Cloudflare free-plan deploy).
-- Same opaque keys as the disk / R2 stores, e.g. kawach/<uuid>.pdf. Access control stays in the API routes.
CREATE TABLE stored_files (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
