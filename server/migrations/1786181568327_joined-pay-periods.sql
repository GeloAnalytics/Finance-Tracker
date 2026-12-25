-- Up Migration
-- Scheduled paydays that carry on the pay period before them instead of
-- starting one, for pay that has to last through both.
ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_paydays DATE[] NOT NULL DEFAULT '{}';

-- Down Migration
ALTER TABLE users DROP COLUMN IF EXISTS joined_paydays;
