-- Up Migration
-- Notes with their pictures and files, and the month-ahead budget planner.

CREATE TABLE IF NOT EXISTS notes (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id);

CREATE TABLE IF NOT EXISTS note_attachments (
    id SERIAL PRIMARY KEY,
    note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    size INTEGER NOT NULL CHECK (size > 0),
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_note_attachments_note ON note_attachments(note_id);
CREATE INDEX IF NOT EXISTS idx_note_attachments_user ON note_attachments(user_id);

-- A planned line of income or spending for one month (YYYY-MM). Bills and debt
-- payments are not stored here: the planner reads them where they already are.
CREATE TABLE IF NOT EXISTS plan_items (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month CHAR(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('income', 'expense')),
    name VARCHAR(100) NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
    -- Which pay period of the month it belongs to; NULL splits it between them.
    pay_slot SMALLINT CHECK (pay_slot BETWEEN 1 AND 4),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_plan_items_user_month ON plan_items(user_id, month);

-- Bills or debts left out of one month's plan, so nothing is counted twice.
CREATE TABLE IF NOT EXISTS plan_exclusions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month CHAR(7) NOT NULL,
    source VARCHAR(10) NOT NULL CHECK (source IN ('bill', 'debt')),
    ref_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, month, source, ref_id)
);

-- Down Migration
DROP TABLE IF EXISTS plan_exclusions;
DROP TABLE IF EXISTS plan_items;
DROP TABLE IF EXISTS note_attachments;
DROP TABLE IF EXISTS notes;
