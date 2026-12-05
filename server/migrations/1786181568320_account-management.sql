-- Up Migration
-- Account settings: signing out everywhere and deleting an account.

-- Sessions issued before this moment are refused. Set when the account signs
-- out everywhere or changes its password.
ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ;

-- The admin access log blocked deleting any account an administrator had
-- viewed. Keep the record, without the link to the deleted account.
ALTER TABLE admin_access_log ALTER COLUMN target_user_id DROP NOT NULL;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
              WHERE conname = 'admin_access_log_target_user_id_fkey' AND confdeltype <> 'n') THEN
    ALTER TABLE admin_access_log DROP CONSTRAINT admin_access_log_target_user_id_fkey;
    ALTER TABLE admin_access_log ADD CONSTRAINT admin_access_log_target_user_id_fkey
      FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Down Migration
DELETE FROM admin_access_log WHERE target_user_id IS NULL;
ALTER TABLE admin_access_log DROP CONSTRAINT IF EXISTS admin_access_log_target_user_id_fkey;
ALTER TABLE admin_access_log ADD CONSTRAINT admin_access_log_target_user_id_fkey
  FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE admin_access_log ALTER COLUMN target_user_id SET NOT NULL;
ALTER TABLE users DROP COLUMN IF EXISTS sessions_valid_after;
