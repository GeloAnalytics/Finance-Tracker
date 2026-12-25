-- Up Migration
-- A savings goal can hold spending money that is only being kept for later.
-- From this day the Overview counts what it holds as the user's to spend.
ALTER TABLE savings_goals ADD COLUMN IF NOT EXISTS spend_from DATE;

-- Down Migration
ALTER TABLE savings_goals DROP COLUMN IF EXISTS spend_from;
