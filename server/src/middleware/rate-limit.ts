import { Request, Response, NextFunction } from 'express';
import pool from '../db/connection';

/** Counts one request for a key and reports where its window stands. */
export interface RateLimitStore {
  hit(key: string, windowMs: number): Promise<{ count: number; resetAt: number }>;
}

/**
 * Counters in this process's memory. Each server instance counts on its own,
 * so it is only the fallback when the database cannot be reached, and the
 * store used by unit tests.
 */
export function createMemoryStore(): RateLimitStore {
  const store = new Map<string, { count: number; resetAt: number }>();

  // Periodically sweep expired entries to prevent memory leaks in long-running processes
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of store.entries()) {
      if (record.resetAt <= now) store.delete(key);
    }
  }, 60_000);
  // Allow Node process to exit cleanly during tests
  cleanupTimer.unref?.();

  return {
    async hit(key, windowMs) {
      const now = Date.now();
      const current = store.get(key);
      if (!current || current.resetAt <= now) {
        const fresh = { count: 1, resetAt: now + windowMs };
        store.set(key, fresh);
        return { ...fresh };
      }
      current.count += 1;
      return { ...current };
    },
  };
}

// One atomic statement: concurrent requests on any instance each get their
// own count, and an expired window starts again at 1. Times come from the
// database clock so every instance agrees on when a window ends.
const HIT_SQL = `
  INSERT INTO rate_limits (key, count, reset_at)
  VALUES ($1, 1, NOW() + $2 * INTERVAL '1 millisecond')
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN rate_limits.reset_at <= NOW() THEN 1 ELSE rate_limits.count + 1 END,
    reset_at = CASE WHEN rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
  RETURNING count, (EXTRACT(EPOCH FROM reset_at) * 1000)::float8 AS reset_at_ms`;

/** Share of hits that also delete expired rows, so the table stays small. */
const SWEEP_CHANCE = 0.01;

/**
 * Counters in the rate_limits table, shared by every server instance. On
 * serverless hosts each request may land on a different instance, so
 * in-memory counts would let an attacker multiply the limit.
 */
export function createPostgresStore(
  fallback: RateLimitStore = createMemoryStore(),
  random: () => number = Math.random,
): RateLimitStore {
  let warned = false;
  return {
    async hit(key, windowMs) {
      try {
        const result = await pool.query(HIT_SQL, [key, windowMs]);
        const row = result.rows[0];
        if (!row) throw new Error('rate limit update returned no row');
        warned = false;
        if (random() < SWEEP_CHANCE) {
          pool.query('DELETE FROM rate_limits WHERE reset_at < NOW()').catch(() => {});
        }
        return { count: Number(row.count), resetAt: Number(row.reset_at_ms) };
      } catch (err: any) {
        // Keep limiting on this instance rather than not limiting at all.
        if (!warned) {
          console.warn('Rate limit store unavailable, counting in memory:', err?.message);
          warned = true;
        }
        return fallback.hit(key, windowMs);
      }
    },
  };
}

interface RateLimitOptions {
  /** Keeps this limiter's counters apart from the others' in a shared store. */
  name: string;
  windowMs: number;
  max: number;
  message: string;
  /** Defaults to the client IP. */
  key?: (req: Request) => string;
  /** Defaults to the database, or memory under unit tests (which have no database). */
  store?: RateLimitStore;
}

export function createRateLimiter(options: RateLimitOptions) {
  const store = options.store
    ?? (process.env.NODE_ENV === 'test' ? createMemoryStore() : createPostgresStore());

  return async (req: Request, res: Response, next: NextFunction) => {
    const client = options.key?.(req) || req.ip || req.socket.remoteAddress || 'unknown';

    let count: number;
    let resetAt: number;
    try {
      ({ count, resetAt } = await store.hit(`${options.name}:${client}`, options.windowMs));
    } catch (err) {
      return next(err);
    }

    res.setHeader('X-RateLimit-Limit', options.max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, options.max - count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(resetAt / 1000));

    if (count > options.max) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)));
      return res.status(429).json({ error: options.message });
    }
    next();
  };
}

export const loginRateLimit = createRateLimiter({
  name: 'login',
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many login attempts. Please try again later.',
});

// The per-address limit alone lets someone with many addresses keep guessing
// one account's password. This caps guesses at any one account, set well
// above what its owner would ever type.
export const loginAccountRateLimit = createRateLimiter({
  name: 'login-account',
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many login attempts for this account. Please wait 15 minutes and try again.',
  key: req => {
    const body = req.body ?? {};
    const id = [body.identifier, body.email, body.username].find(v => typeof v === 'string' && v.trim());
    return id ? `account:${id.trim().toLowerCase().slice(0, 255)}` : '';
  },
});

// Changing the password and deleting the account both check the password, so
// a stolen session must not be able to use them to guess it.
export const accountPasswordRateLimit = createRateLimiter({
  name: 'account-password',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many password attempts. Please wait 15 minutes and try again.',
  key: req => (req.user ? `user:${req.user.id}` : ''),
});

// Each chat message costs a Gemini call, so cap it per account.
export const advisorRateLimit = createRateLimiter({
  name: 'advisor',
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Too many advisor messages. Please wait a few minutes.',
  key: req => (req.user ? `user:${req.user.id}` : ''),
});

export const registerRateLimit = createRateLimiter({
  name: 'register',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many account registrations from this IP. Please try again later.',
});
