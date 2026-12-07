-- District-wise sales territories. A salesman (internal_users.department = 'Salesman') covers several districts;
-- every dealer in those districts is mapped to that salesman, and the salesman only ever sees mapped dealers' data.

ALTER TABLE dealers
  ADD COLUMN district VARCHAR(80),
  ADD COLUMN salesman_id UUID REFERENCES internal_users(id) ON DELETE SET NULL,
  -- TRUE when HQ picked the salesman by hand on Add/Edit Dealer; district changes then leave the dealer alone.
  ADD COLUMN salesman_override BOOLEAN NOT NULL DEFAULT FALSE;

-- Existing dealers: the city is the best guess for the district until HQ corrects it.
UPDATE dealers SET district = city WHERE district IS NULL;

CREATE INDEX idx_dealers_salesman ON dealers(salesman_id);
CREATE INDEX idx_dealers_district_key ON dealers((lower(btrim(regexp_replace(district, '\s+', ' ', 'g')))));

-- One row per district a salesman covers. district_key is the normalised name (trimmed, single spaces, lower case),
-- so a district belongs to at most one salesman.
CREATE TABLE salesman_districts (
  district_key VARCHAR(80) PRIMARY KEY,
  district VARCHAR(80) NOT NULL,
  user_id UUID NOT NULL REFERENCES internal_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_salesman_districts_user ON salesman_districts(user_id);
