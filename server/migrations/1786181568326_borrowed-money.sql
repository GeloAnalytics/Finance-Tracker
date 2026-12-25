-- Up Migration
-- Money borrowed is neither income nor spending: it raises the balance and has
-- to be paid back. debt_id then names the debt it added to.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN ('income', 'expense', 'borrowed'));

-- Down Migration
-- The older app only knows money in as income, and links only payments to a debt.
UPDATE transactions SET type = 'income', debt_id = NULL WHERE type = 'borrowed';
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN ('income', 'expense'));
