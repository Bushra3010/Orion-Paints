-- Orion Suraksha Kawach becomes Group Health Insurance (GHI), family floater: one sum insured shared by the
-- painter, spouse and children. The family members are frozen on each policy, like the nominee snapshot.
-- Each element: {"name": "...", "relation": "spouse" | "son" | "daughter", "dob": "YYYY-MM-DD"}.
-- Existing policies covered the painter alone, so they get an empty list.
ALTER TABLE kawach_policies
  ADD COLUMN members JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT kawach_members_is_array CHECK (jsonb_typeof(members) = 'array');

-- The cover is now editable by HQ (plan-wide in kawach_settings, per policy on kawach_policies): keep it positive.
ALTER TABLE kawach_settings ADD CONSTRAINT kawach_settings_cover_positive CHECK (coverage_amount > 0);
ALTER TABLE kawach_policies ADD CONSTRAINT kawach_policy_cover_positive CHECK (coverage_amount > 0);
