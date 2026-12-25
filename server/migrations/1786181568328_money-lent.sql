-- Up Migration
-- Money lent to someone leaves the balance without being spending, and coming
-- back it is not income. Each person who owes the user has one row here; what
-- they still owe is worked out from the entries that point at it.
CREATE TABLE IF NOT EXISTS loans_given (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    due_date DATE,
    -- Lent before the user kept records, so no entry says so.
    untracked DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (untracked >= 0),
    -- The rest is not expected back.
    forgiven BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_loans_given_user ON loans_given(user_id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS loan_id INTEGER REFERENCES loans_given(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_loan ON transactions(loan_id) WHERE loan_id IS NOT NULL;
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check
    CHECK (type IN ('income', 'expense', 'borrowed', 'lent', 'repaid'));

-- Down Migration
-- The older app only knows money out as spending and money in as income.
UPDATE transactions SET type = CASE type WHEN 'lent' THEN 'expense' ELSE 'income' END WHERE type IN ('lent', 'repaid');
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_type_check CHECK (type IN ('income', 'expense', 'borrowed'));
ALTER TABLE transactions DROP COLUMN IF EXISTS loan_id;
DROP TABLE IF EXISTS loans_given;
