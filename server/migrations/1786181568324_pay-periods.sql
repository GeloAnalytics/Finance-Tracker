-- Up Migration
ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_days SMALLINT[];
-- The day of its month that a limit's pay period began, 1 for calendar months.
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS start_day SMALLINT NOT NULL DEFAULT 1 CHECK (start_day BETWEEN 1 AND 31);
-- Two pay periods can begin in one month, so the day is part of what is unique.
ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budgets_user_id_category_id_month_year_key;
ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budgets_category_id_month_year_key;
CREATE UNIQUE INDEX IF NOT EXISTS budgets_user_category_period_key ON budgets (user_id, category_id, year, month, start_day);

-- Down Migration
DROP INDEX IF EXISTS budgets_user_category_period_key;
-- One limit a month again: keep the earliest.
DELETE FROM budgets b USING budgets o
 WHERE o.user_id = b.user_id AND o.category_id = b.category_id
   AND o.year = b.year AND o.month = b.month AND o.start_day < b.start_day;
ALTER TABLE budgets ADD CONSTRAINT budgets_user_id_category_id_month_year_key UNIQUE (user_id, category_id, month, year);
ALTER TABLE budgets DROP COLUMN IF EXISTS start_day;
ALTER TABLE users DROP COLUMN IF EXISTS pay_days;
