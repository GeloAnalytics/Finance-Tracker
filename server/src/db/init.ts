import bcrypt from 'bcryptjs';
import { PoolClient } from 'pg';
import pool from './connection';

/**
 * Auto-initialize the database:
 * 1. Test connectivity
 * 2. Create tables if they don't exist
 * 3. Seed categories if empty
 *
 * Schema changes now belong in migrations/ (see `npm run migrate:create`),
 * not here — this stays only as a defensive fallback for a fresh boot before
 * migrations have been run, so it must keep matching the baseline migration.
 */
export async function initializeDatabase(): Promise<void> {
  const client = await pool.connect();
  try {
    // One transaction with an advisory lock: concurrent cold starts take turns,
    // and a failure leaves nothing half-applied. The lock is transaction-scoped
    // so it also works through a transaction-mode connection pooler.
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(727274)');

    // ── 1. Connectivity test ────────────────────────────────────────
    const result = await client.query('SELECT NOW() as now');
    console.log(`📦 Database connected at ${result.rows[0].now}`);

    // ── 2. Create tables ────────────────────────────────────────────
    await client.query(`
      -- Users table
      CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username VARCHAR(100) NOT NULL UNIQUE,
          email VARCHAR(255) NOT NULL UNIQUE,
          password_hash VARCHAR(255) NOT NULL,
          role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      -- Categories (pre-seeded with common finance categories)
      CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          name VARCHAR(50) NOT NULL,
          icon VARCHAR(10),
          type VARCHAR(20) NOT NULL CHECK (type IN ('income', 'expense', 'both')),
          budget_group VARCHAR(30) CHECK (budget_group IN ('needs', 'wants', 'tithes', 'savings', 'debt_payments'))
      );

      -- Transactions
      CREATE TABLE IF NOT EXISTS transactions (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          type VARCHAR(10) NOT NULL CHECK (type IN ('income', 'expense', 'borrowed', 'lent', 'repaid')),
          amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          description TEXT,
          date DATE NOT NULL DEFAULT CURRENT_DATE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      -- Budgets (monthly per category per user)
      CREATE TABLE IF NOT EXISTS budgets (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          category_id INTEGER REFERENCES categories(id) ON DELETE CASCADE,
          amount DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
          month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
          year INTEGER NOT NULL CHECK (year >= 2020),
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(user_id, category_id, month, year)
      );

      -- Debts
      CREATE TABLE IF NOT EXISTS debts (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          name VARCHAR(100) NOT NULL,
          total_amount DECIMAL(12,2) NOT NULL CHECK (total_amount > 0),
          current_balance DECIMAL(12,2) NOT NULL CHECK (current_balance >= 0),
          interest_rate DECIMAL(5,2) NOT NULL DEFAULT 0 CHECK (interest_rate >= 0),
          minimum_payment DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (minimum_payment >= 0),
          due_date INTEGER CHECK (due_date BETWEEN 1 AND 31),
          is_active BOOLEAN DEFAULT TRUE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      -- Savings Goals
      CREATE TABLE IF NOT EXISTS savings_goals (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          name VARCHAR(100) NOT NULL,
          target_amount DECIMAL(12,2) NOT NULL CHECK (target_amount > 0),
          current_amount DECIMAL(12,2) DEFAULT 0 CHECK (current_amount >= 0),
          deadline DATE,
          icon VARCHAR(10) DEFAULT '🎯',
          is_completed BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      -- Bills and Shopping Items (Things to Pay & Things to Buy)
      CREATE TABLE IF NOT EXISTS bills_and_items (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          item_type VARCHAR(20) NOT NULL CHECK (item_type IN ('bill', 'to_buy')),
          name VARCHAR(150) NOT NULL,
          amount DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
          due_date DATE,
          category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
          status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
          notes TEXT,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      -- User Custom Budget Allocations
      CREATE TABLE IF NOT EXISTS user_budget_allocations (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          group_key VARCHAR(30) NOT NULL CHECK (group_key IN ('needs', 'wants', 'tithes', 'savings', 'debt_payments')),
          percentage DECIMAL(5,2) NOT NULL CHECK (percentage > 0 AND percentage <= 100),
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(user_id, group_key)
      );

      -- Chat Messages (advisor history)
      CREATE TABLE IF NOT EXISTS chat_messages (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          role VARCHAR(10) NOT NULL CHECK (role IN ('user', 'advisor')),
          content TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS admin_access_log (
          id BIGSERIAL PRIMARY KEY,
          admin_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          action VARCHAR(50) NOT NULL,
          ip_address INET,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );

      -- Home modules (mirrors migrations/1786181568317)
      CREATE TABLE IF NOT EXISTS grocery_items (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name VARCHAR(150) NOT NULL,
          quantity DECIMAL(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
          unit VARCHAR(30),
          price DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
          aisle VARCHAR(30) NOT NULL DEFAULT 'other'
              CHECK (aisle IN ('produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'beverages', 'household', 'other')),
          is_checked BOOLEAN NOT NULL DEFAULT FALSE,
          note VARCHAR(300),
          archived_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_grocery_items_user ON grocery_items(user_id) WHERE archived_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_grocery_items_history ON grocery_items(user_id, archived_at DESC) WHERE archived_at IS NOT NULL;

      CREATE TABLE IF NOT EXISTS tasks (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
          title VARCHAR(200) NOT NULL,
          notes TEXT,
          priority VARCHAR(10) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
          status VARCHAR(10) NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
          due_date DATE,
          completed_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id);

      CREATE TABLE IF NOT EXISTS dishes (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name VARCHAR(150) NOT NULL,
          kind VARCHAR(10) NOT NULL DEFAULT 'cook' CHECK (kind IN ('cook', 'order')),
          meal_types TEXT[] NOT NULL DEFAULT '{}'
              CHECK (meal_types <@ ARRAY['breakfast', 'lunch', 'dinner', 'snack']::text[]),
          servings INTEGER NOT NULL DEFAULT 1 CHECK (servings BETWEEN 1 AND 100),
          prep_minutes INTEGER CHECK (prep_minutes BETWEEN 0 AND 1440),
          instructions TEXT,
          is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dishes_user ON dishes(user_id);

      CREATE TABLE IF NOT EXISTS dish_ingredients (
          id SERIAL PRIMARY KEY,
          dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
          name VARCHAR(150) NOT NULL,
          quantity DECIMAL(10,2) CHECK (quantity > 0),
          unit VARCHAR(30),
          sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_dish_ingredients_dish ON dish_ingredients(dish_id);

      CREATE TABLE IF NOT EXISTS meal_plan_entries (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          date DATE NOT NULL,
          slot VARCHAR(10) NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner', 'snack')),
          dish_id INTEGER REFERENCES dishes(id) ON DELETE SET NULL,
          title VARCHAR(150) NOT NULL,
          created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_meal_plan_user_date ON meal_plan_entries(user_id, date);

      -- Rate-limit counters shared by every server instance (migration 1786181568318)
      CREATE TABLE IF NOT EXISTS rate_limits (
          key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          reset_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits(reset_at);

      -- Sessions ended by logging out (migration 1786181568319)
      CREATE TABLE IF NOT EXISTS revoked_tokens (
          jti TEXT PRIMARY KEY,
          expires_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON revoked_tokens(expires_at);

      -- Indexes for performance
      CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
      CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category_id);
      CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
      CREATE INDEX IF NOT EXISTS idx_budgets_month_year ON budgets(month, year);
      CREATE INDEX IF NOT EXISTS idx_budgets_user ON budgets(user_id);
      CREATE INDEX IF NOT EXISTS idx_debts_user ON debts(user_id);
      CREATE INDEX IF NOT EXISTS idx_savings_goals_user ON savings_goals(user_id);
      CREATE INDEX IF NOT EXISTS idx_bills_items_user ON bills_and_items(user_id);
      CREATE INDEX IF NOT EXISTS idx_bills_items_type ON bills_and_items(item_type);
      CREATE INDEX IF NOT EXISTS idx_bills_items_status ON bills_and_items(status);
      CREATE INDEX IF NOT EXISTS idx_user_budget_allocations_user ON user_budget_allocations(user_id);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_user ON chat_messages(user_id);
    `);
    console.log('✅ Database tables verified / created');

    // Defensive upgrades for databases created before the role columns were
    // introduced. Production still applies the versioned migration first.
    await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'user'");
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE');

    // Account settings (mirrors migrations/1786181568320): signing out
    // everywhere, and deleting an account an administrator once viewed.
    await client.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ');
    await client.query('ALTER TABLE admin_access_log ALTER COLUMN target_user_id DROP NOT NULL');
    await client.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'admin_access_log_target_user_id_fkey' AND confdeltype <> 'n') THEN
          ALTER TABLE admin_access_log DROP CONSTRAINT admin_access_log_target_user_id_fkey;
          ALTER TABLE admin_access_log ADD CONSTRAINT admin_access_log_target_user_id_fkey
            FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    // Keep the password-only owner shortcut usable for local development. It
    // still resolves to a real users row, so foreign keys and user isolation
    // behave exactly like a normally registered account. Production uses the
    // explicit ADMIN_EMAIL/ADMIN_PASSWORD_HASH bootstrap below instead.
    if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test' && process.env.AUTH_PASSWORD) {
      const ownerEmail = 'owner@financewise.local';
      const owner = await client.query(
        'SELECT id FROM users WHERE LOWER(email) = $1 OR LOWER(username) = $2 LIMIT 1',
        [ownerEmail, 'owner']
      );
      if (owner.rows.length === 0) {
        const ownerHash = await bcrypt.hash(process.env.AUTH_PASSWORD, 10);
        await client.query(
          "INSERT INTO users (username, email, password_hash, role) VALUES ('owner', $1, $2, 'admin') ON CONFLICT DO NOTHING",
          [ownerEmail, ownerHash]
        );
        console.log('✅ Local owner account ensured');
      }
    }

    // Link a paid bill to the expense it created, so reopening it can undo it.
    await client.query(
      'ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS paid_transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL'
    );

    // Goals holding spending money for later (mirrors migrations/1786181568329).
    await client.query('ALTER TABLE savings_goals ADD COLUMN IF NOT EXISTS spend_from DATE');

    // Per-account categories and payment links (mirrors migrations/1786181568321).
    await client.query(`
      ALTER TABLE categories ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
      ALTER TABLE categories ADD COLUMN IF NOT EXISTS source_id INTEGER;
      CREATE INDEX IF NOT EXISTS idx_categories_user ON categories(user_id);
      ALTER TABLE transactions ADD COLUMN IF NOT EXISTS debt_id INTEGER REFERENCES debts(id) ON DELETE SET NULL;
      ALTER TABLE transactions ADD COLUMN IF NOT EXISTS savings_goal_id INTEGER REFERENCES savings_goals(id) ON DELETE SET NULL;
    `);

    // Wallets, set-aside money and monthly bills (mirrors migrations/1786181568322).
    await client.query(`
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
      -- Payments still to make on a monthly item that ends; NULL has no end.
      ALTER TABLE bills_and_items ADD COLUMN IF NOT EXISTS repeat_left SMALLINT CHECK (repeat_left > 0);
    `);

    // Pay periods (mirrors migrations/1786181568324 and 1786181568327).
    await client.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS pay_days SMALLINT[];
      -- Paydays that carry on the pay period before them instead of starting one.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_paydays DATE[] NOT NULL DEFAULT '{}';
      -- The day of its month that a limit's pay period began, 1 for calendar months.
      ALTER TABLE budgets ADD COLUMN IF NOT EXISTS start_day SMALLINT NOT NULL DEFAULT 1 CHECK (start_day BETWEEN 1 AND 31);
      -- Two pay periods can begin in one month, so the day is part of what is unique.
      ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budgets_user_id_category_id_month_year_key;
      ALTER TABLE budgets DROP CONSTRAINT IF EXISTS budgets_category_id_month_year_key;
      CREATE UNIQUE INDEX IF NOT EXISTS budgets_user_category_period_key ON budgets (user_id, category_id, year, month, start_day);
    `);

    // Notes and the budget planner (mirrors migrations/1786181568325).
    await client.query(`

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
    `);

    // Borrowed money as its own type, and money lent to others with the people
    // who owe it (mirrors migrations/1786181568326 and 1786181568328).
    await client.query(`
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
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'transactions'::regclass AND pg_get_constraintdef(oid) LIKE '%repaid%'
        ) THEN
          ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_type_check;
          ALTER TABLE transactions ADD CONSTRAINT transactions_type_check
            CHECK (type IN ('income', 'expense', 'borrowed', 'lent', 'repaid'));
        END IF;
      END $$;
    `);

    // Optional deployment bootstrap for the developer/support account. The
    // password is supplied only as a bcrypt hash through the environment.
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const adminHash = process.env.ADMIN_PASSWORD_HASH;
    const adminUsername = process.env.ADMIN_USERNAME?.trim() || 'developer';
    if (adminEmail && adminHash) {
      const existingAdmin = await client.query('SELECT id, role FROM users WHERE LOWER(email) = $1', [adminEmail]);
      let adminId: number | null = null;
      if (existingAdmin.rows.length > 0) {
        // Never promote an ordinary account just because its email matches:
        // anyone could have registered it. Use `npm run promote-user`.
        if (existingAdmin.rows[0].role === 'admin') {
          adminId = existingAdmin.rows[0].id;
          await client.query('UPDATE users SET is_active = TRUE, updated_at = NOW() WHERE id = $1', [adminId]);
        } else {
          console.warn('⚠️  ADMIN_EMAIL belongs to a non-admin account; not promoting it automatically. Run: npm run promote-user -- <email>');
        }
      } else {
        const insertedAdmin = await client.query(
          "INSERT INTO users (username, email, password_hash, role) VALUES ($1, $2, $3, 'admin') ON CONFLICT DO NOTHING RETURNING id",
          [adminUsername, adminEmail, adminHash]
        );
        adminId = insertedAdmin.rows[0]?.id ?? null;
        if (adminId === null) console.warn('⚠️  ADMIN_USERNAME is already taken; administrator account not created.');
      }
      // Older single-user deployments have rows with no owner. Claim those
      // rows for the explicitly configured developer account once, so they
      // remain available to support without becoming visible to new users.
      if (adminId !== null) {
        for (const table of ['transactions', 'budgets', 'debts', 'savings_goals', 'bills_and_items', 'user_budget_allocations', 'chat_messages']) {
          await client.query(`UPDATE ${table} SET user_id = $1 WHERE user_id IS NULL`, [adminId]);
        }
        console.log('✅ Administrator account ensured');
      }
    }

    // ── 3. Seed categories if empty ─────────────────────────────────
    const existing = await client.query('SELECT COUNT(*) FROM categories WHERE user_id IS NULL');
    if (parseInt(existing.rows[0].count) === 0) {
      const categories = [
        // Income categories
        { name: 'Salary', icon: '💼', type: 'income', budget_group: null },
        { name: 'Freelance', icon: '💻', type: 'income', budget_group: null },
        { name: 'Side Hustle', icon: '🔧', type: 'income', budget_group: null },
        { name: 'Gifts', icon: '🎁', type: 'both', budget_group: null },
        { name: 'Other Income', icon: '💵', type: 'income', budget_group: null },

        // Needs (50%)
        { name: 'Rent / Housing', icon: '🏠', type: 'expense', budget_group: 'needs' },
        { name: 'Groceries', icon: '🛒', type: 'expense', budget_group: 'needs' },
        { name: 'Utilities', icon: '💡', type: 'expense', budget_group: 'needs' },
        { name: 'Transportation', icon: '🚌', type: 'expense', budget_group: 'needs' },
        { name: 'Insurance', icon: '🛡️', type: 'expense', budget_group: 'needs' },
        { name: 'Healthcare', icon: '🏥', type: 'expense', budget_group: 'needs' },
        { name: 'Phone / Internet', icon: '📱', type: 'expense', budget_group: 'needs' },

        // Wants (30%)
        { name: 'Dining Out', icon: '🍕', type: 'expense', budget_group: 'wants' },
        { name: 'Entertainment', icon: '🎬', type: 'expense', budget_group: 'wants' },
        { name: 'Shopping', icon: '🛍️', type: 'expense', budget_group: 'wants' },
        { name: 'Subscriptions', icon: '📺', type: 'expense', budget_group: 'wants' },
        { name: 'Hobbies', icon: '🎮', type: 'expense', budget_group: 'wants' },
        { name: 'Personal Care', icon: '💅', type: 'expense', budget_group: 'wants' },
        { name: 'Travel', icon: '✈️', type: 'expense', budget_group: 'wants' },

        // Savings (20%)
        { name: 'Emergency Fund', icon: '🆘', type: 'expense', budget_group: 'savings' },
        { name: 'Investments', icon: '📈', type: 'expense', budget_group: 'savings' },
        { name: 'Savings', icon: '🏦', type: 'expense', budget_group: 'savings' },

        // Optional groups
        { name: 'Debt Payment', icon: '💳', type: 'expense', budget_group: 'debt_payments' },
        { name: 'Tithes & Giving', icon: '🙏', type: 'expense', budget_group: 'tithes' },
      ];

      for (const cat of categories) {
        await client.query(
          'INSERT INTO categories (name, icon, type, budget_group) VALUES ($1, $2, $3, $4)',
          [cat.name, cat.icon, cat.type, cat.budget_group]
        );
      }
      console.log(`✅ Seeded ${categories.length} categories`);
    } else {
      console.log(`ℹ️  Categories already exist (${existing.rows[0].count} found)`);
      await upgradeCategories(client);
    }

    await client.query('COMMIT');

    console.log('🎉 Database initialization complete!');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Databases seeded before the tithes / debt payment groups were usable.
// Mirrors migrations/1786181568316.
async function upgradeCategories(client: PoolClient): Promise<void> {
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'categories'::regclass AND pg_get_constraintdef(oid) LIKE '%debt_payments%'
      ) THEN
        ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_budget_group_check;
        ALTER TABLE categories ALTER COLUMN budget_group TYPE VARCHAR(30);
        ALTER TABLE categories ADD CONSTRAINT categories_budget_group_check
          CHECK (budget_group IN ('needs', 'wants', 'tithes', 'savings', 'debt_payments'));
      END IF;
    END $$;
  `);
  await client.query("UPDATE categories SET budget_group = 'debt_payments' WHERE name = 'Debt Payment' AND budget_group = 'savings' AND user_id IS NULL");
  await client.query(`
    INSERT INTO categories (name, icon, type, budget_group)
    SELECT 'Tithes & Giving', '🙏', 'expense', 'tithes'
    WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Tithes & Giving' AND user_id IS NULL)
  `);
}
