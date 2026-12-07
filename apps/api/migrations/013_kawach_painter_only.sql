-- Orion Suraksha Kawach covers the registered painter only (the client reversed the GHI family floater of 010):
-- cashless medical treatment up to Rs 3,00,000 at the insurance partner's network (tie-up) hospitals.
--
-- 1) No family members on any policy. The `members` column stays (old app builds may still send the field; the
--    API ignores it) but is emptied everywhere.
UPDATE kawach_policies SET members = '[]'::jsonb WHERE members <> '[]'::jsonb;

-- 2) The cover is capped at Rs 3,00,000, plan-wide and per policy.
UPDATE kawach_settings SET coverage_amount = 300000, updated_at = NOW() WHERE coverage_amount > 300000;
UPDATE kawach_policies SET coverage_amount = 300000, updated_at = NOW() WHERE coverage_amount > 300000;

ALTER TABLE kawach_settings ALTER COLUMN coverage_amount SET DEFAULT 300000;
ALTER TABLE kawach_policies ALTER COLUMN coverage_amount SET DEFAULT 300000;

ALTER TABLE kawach_settings ADD CONSTRAINT kawach_settings_cover_max CHECK (coverage_amount <= 300000);
ALTER TABLE kawach_policies ADD CONSTRAINT kawach_policy_cover_max CHECK (coverage_amount <= 300000);
