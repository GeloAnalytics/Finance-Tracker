-- Up Migration
-- Each account edits its own categories. Rows with no owner are the defaults an
-- account is copied from the first time it needs them; source_id remembers
-- which default a copy came from.
ALTER TABLE categories ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS source_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);

-- Link an expense to the debt or savings goal it paid into, so editing or
-- deleting it can be applied there too.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS debt_id INTEGER REFERENCES debts(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS savings_goal_id INTEGER REFERENCES savings_goals(id) ON DELETE SET NULL;

-- Down Migration
ALTER TABLE transactions DROP COLUMN IF EXISTS savings_goal_id;
ALTER TABLE transactions DROP COLUMN IF EXISTS debt_id;
-- Point records back at the defaults before the account copies are removed.
UPDATE transactions t SET category_id = c.source_id FROM categories c WHERE t.category_id = c.id AND c.user_id IS NOT NULL;
UPDATE budgets b SET category_id = c.source_id FROM categories c WHERE b.category_id = c.id AND c.user_id IS NOT NULL AND c.source_id IS NOT NULL;
UPDATE bills_and_items i SET category_id = c.source_id FROM categories c WHERE i.category_id = c.id AND c.user_id IS NOT NULL;
DELETE FROM categories WHERE user_id IS NOT NULL;
DROP INDEX IF EXISTS idx_categories_user;
ALTER TABLE categories DROP COLUMN IF EXISTS source_id;
ALTER TABLE categories DROP COLUMN IF EXISTS user_id;
