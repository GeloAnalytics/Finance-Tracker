-- Up Migration
-- Where money is kept: cash, a bank account, an e-wallet.
CREATE TABLE IF NOT EXISTS wallets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    icon VARCHAR(10),
    -- Money already in it that was never recorded as income.
    opening_balance DECIMAL(12,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallets_user ON wallets(user_id);

-- Money moved between wallets; a missing end means "not in a wallet".
CREATE TABLE IF NOT EXISTS wallet_transfers (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_wallet_id INTEGER REFERENCES wallets(id) ON DELETE SET NULL,
    to_wallet_id INTEGER REFERENCES wallets(id) ON DELETE SET NULL,
    amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    date DATE NOT NULL,
    note VARCHAR(200),
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallet_transfers_user ON wallet_transfers(user_id);

-- Money set aside by hand for something, not spent yet.
CREATE TABLE IF NOT EXISTS reserves (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    icon VARCHAR(10),
    amount DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reserves_user ON reserves(user_id);

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS wallet_id INTEGER REFERENCES wallets(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reserve_id INTEGER REFERENCES reserves(id) ON DELETE SET NULL;

-- Unspent money in this limit moves on to the next month.
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS rollover BOOLEAN NOT NULL DEFAULT FALSE;

-- A monthly bill creates the next one when it is paid. repeat_day keeps the
-- original day, so a bill due on the 31st returns to it after a short month.
ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS repeat_monthly BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS repeat_day SMALLINT;
ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS next_bill_id INTEGER REFERENCES bills_and_items(id) ON DELETE SET NULL;

-- Down Migration
ALTER TABLE bills_and_items DROP COLUMN IF EXISTS next_bill_id;
ALTER TABLE bills_and_items DROP COLUMN IF EXISTS repeat_day;
ALTER TABLE bills_and_items DROP COLUMN IF EXISTS repeat_monthly;
ALTER TABLE budgets DROP COLUMN IF EXISTS rollover;
ALTER TABLE transactions DROP COLUMN IF EXISTS reserve_id;
ALTER TABLE transactions DROP COLUMN IF EXISTS wallet_id;
DROP TABLE IF EXISTS reserves;
DROP TABLE IF EXISTS wallet_transfers;
DROP TABLE IF EXISTS wallets;
