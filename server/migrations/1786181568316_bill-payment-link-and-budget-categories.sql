-- Up Migration
-- Link a paid bill to the expense it created, so reopening it can undo it.
ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS paid_transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL;

-- Make the tithes and debt payment budget groups usable. Guarded so an empty
-- categories table stays empty and the app can still seed the full list.
ALTER TABLE categories ALTER COLUMN budget_group TYPE VARCHAR(30);
UPDATE categories SET budget_group = 'debt_payments' WHERE name = 'Debt Payment' AND budget_group = 'savings';
INSERT INTO categories (name, icon, type, budget_group)
SELECT 'Tithes & Giving', '🙏', 'expense', 'tithes'
WHERE EXISTS (SELECT 1 FROM categories)
  AND NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Tithes & Giving');

-- Down Migration
UPDATE categories SET budget_group = 'savings' WHERE name = 'Debt Payment' AND budget_group = 'debt_payments';
ALTER TABLE bills_and_items DROP COLUMN IF EXISTS paid_transaction_id;
