-- Up Migration
-- Rate-limit counters, shared by every server instance. One row per limiter
-- and client (for example "login:203.0.113.1"); a row whose window has ended
-- is reused or swept.

CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    reset_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits(reset_at);

-- Down Migration
DROP INDEX IF EXISTS idx_rate_limits_reset_at;
DROP TABLE IF EXISTS rate_limits;
