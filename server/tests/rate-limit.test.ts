import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', () => ({ default: { query } }));

import {
  createMemoryStore,
  createPostgresStore,
  createRateLimiter,
  RateLimitStore,
} from '../src/middleware/rate-limit';

beforeEach(() => {
  query.mockReset();
});

const appWith = (limiter: express.RequestHandler) => {
  const app = express();
  app.post('/', limiter, (_req, res) => res.json({ ok: true }));
  return app;
};

describe('createRateLimiter', () => {
  it('allows max requests in a window, then answers 429 with Retry-After', async () => {
    const app = appWith(createRateLimiter({ name: 't', windowMs: 60_000, max: 3, message: 'slow down', store: createMemoryStore() }));
    for (let i = 3; i >= 1; i--) {
      const ok = await request(app).post('/');
      expect(ok.status).toBe(200);
      expect(ok.headers['x-ratelimit-remaining']).toBe(String(i - 1));
    }
    const blocked = await request(app).post('/');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'slow down' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('keeps each limiter apart in a shared store', async () => {
    const shared = createMemoryStore();
    const login = appWith(createRateLimiter({ name: 'login', windowMs: 60_000, max: 1, message: 'x', store: shared }));
    const register = appWith(createRateLimiter({ name: 'register', windowMs: 60_000, max: 1, message: 'x', store: shared }));
    expect((await request(login).post('/')).status).toBe(200);
    expect((await request(register).post('/')).status).toBe(200);
    expect((await request(login).post('/')).status).toBe(429);
  });

  it('passes store errors to Express instead of hanging', async () => {
    const broken: RateLimitStore = { hit: async () => { throw new Error('boom'); } };
    const res = await request(appWith(createRateLimiter({ name: 't', windowMs: 1000, max: 1, message: 'x', store: broken }))).post('/');
    expect(res.status).toBe(500);
  });
});

describe('createMemoryStore', () => {
  it('starts a new window once the old one ends', async () => {
    vi.useFakeTimers();
    try {
      const store = createMemoryStore();
      expect((await store.hit('k', 1000)).count).toBe(1);
      expect((await store.hit('k', 1000)).count).toBe(2);
      vi.advanceTimersByTime(1001);
      expect((await store.hit('k', 1000)).count).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createPostgresStore', () => {
  it('counts in the database with one atomic upsert', async () => {
    query.mockResolvedValueOnce({ rows: [{ count: 4, reset_at_ms: 1_700_000_000_000 }] });
    const store = createPostgresStore(createMemoryStore(), () => 1);
    expect(await store.hit('login:1.2.3.4', 900_000)).toEqual({ count: 4, resetAt: 1_700_000_000_000 });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO rate_limits[\s\S]*ON CONFLICT \(key\) DO UPDATE/);
    expect(params).toEqual(['login:1.2.3.4', 900_000]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('sometimes sweeps expired rows', async () => {
    query.mockResolvedValue({ rows: [{ count: 1, reset_at_ms: 0 }] });
    await createPostgresStore(createMemoryStore(), () => 0).hit('k', 1000);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toMatch(/DELETE FROM rate_limits WHERE reset_at < NOW\(\)/);
  });

  it('falls back to counting in memory when the database fails', async () => {
    query.mockRejectedValue(new Error('connection refused'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const store = createPostgresStore(createMemoryStore(), () => 1);
      expect((await store.hit('k', 60_000)).count).toBe(1);
      expect((await store.hit('k', 60_000)).count).toBe(2);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
