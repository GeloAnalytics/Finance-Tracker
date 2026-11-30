import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { types } from 'pg';

const { query, clientQuery, release } = vi.hoisted(() => ({
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../src/db/connection', async () => {
  // Loading the real module registers its pg type parsers; only the pool is faked.
  await vi.importActual('../src/db/connection');
  return { default: { query, connect: vi.fn(async () => ({ query: clientQuery, release })) } };
});

import { app } from '../src/app';
import { calculatePayoff } from '../src/services/payoff';
import { getToday } from '../src/utils/dates';

const auth = () => ({
  Authorization: `Bearer ${jwt.sign({ sub: 1, username: 'u', role: 'user' }, 'test-secret-for-vitest')}`,
});
const statements = () => clientQuery.mock.calls.map(([sql]) => String(sql).trim());

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
  clientQuery.mockReset().mockResolvedValue({ rows: [] });
  release.mockReset();
});

describe('calendar dates', () => {
  it('keeps DATE columns as plain YYYY-MM-DD strings', () => {
    expect(types.getTypeParser(1082)('2026-11-30')).toBe('2026-11-30');
  });

  it('uses the client date when it is within a day of UTC, else the app time zone', () => {
    const now = new Date('2026-11-30T20:00:00Z'); // already Dec 1 in Manila
    const req = (value?: string) => ({ get: () => value }) as any;
    expect(getToday(req('2026-12-01'), now)).toBe('2026-12-01');
    expect(getToday(req('2020-01-01'), now)).toBe('2026-12-01');
    expect(getToday(req('2026-11-31'), now)).toBe('2026-12-01');
    expect(getToday(undefined, now)).toBe('2026-12-01');
  });
});

describe('debt payoff', () => {
  it('rolls a cleared debt’s minimum payment on to the next one', () => {
    const plan = calculatePayoff(
      [
        { name: 'small', balance: 1000, annualRate: 0, minPayment: 500 },
        { name: 'big', balance: 10000, annualRate: 0, minPayment: 500 },
      ],
      'snowball',
    );
    expect(plan).toMatchObject({ payable: true, total_months: 11, total_paid: 11000 });
  });

  it('reports debts that the payments can never clear', () => {
    const plan = calculatePayoff([{ name: 'x', balance: 100000, annualRate: 36, minPayment: 1000 }], 'avalanche');
    expect(plan).toMatchObject({ payable: false, total_months: 0, total_interest: 0 });
  });

  it('targets the highest rate first for avalanche', () => {
    const plan = calculatePayoff(
      [
        { name: 'low', balance: 100, annualRate: 1, minPayment: 10 },
        { name: 'high', balance: 5000, annualRate: 30, minPayment: 200 },
      ],
      'avalanche',
    );
    expect(plan.order[0].name).toBe('high');
  });
});

describe('paying a bill', () => {
  const pay = () => request(app).post('/api/bills/5/pay-or-buy').set(auth()).send({});

  it('rolls everything back when the expense cannot be written', async () => {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO transactions')) throw new Error('boom');
      return { rows: [{ id: 5, amount: 100, item_type: 'bill', name: 'x' }] };
    });
    const res = await pay();
    expect(res.status).toBe(500);
    expect(statements()[0]).toBe('BEGIN');
    expect(statements()).toContain('ROLLBACK');
    expect(statements()).not.toContain('COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('completes a zero-amount item without an expense', async () => {
    clientQuery.mockResolvedValue({ rows: [{ id: 5, amount: 0, item_type: 'bill', name: 'x' }] });
    const res = await pay();
    expect(res.status).toBe(200);
    expect(statements().some(s => s.includes('INSERT INTO transactions'))).toBe(false);
    expect(statements()).toContain('COMMIT');
  });

  it('removes the recorded expense when reopening, only if asked', async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('SELECT paid_transaction_id')
        ? { rows: [{ paid_transaction_id: 77 }] }
        : { rows: [{ id: 5 }] });
    query.mockResolvedValue({ rows: [{ id: 5 }] });

    await request(app).put('/api/bills/5').set(auth()).send({ status: 'pending', remove_payment: true });
    expect(statements().some(s => s.startsWith('DELETE FROM transactions'))).toBe(true);

    clientQuery.mockClear();
    await request(app).put('/api/bills/5').set(auth()).send({ status: 'pending' });
    expect(clientQuery).not.toHaveBeenCalled();
  });
});

describe('chat history', () => {
  it('selects the newest messages and returns them oldest first', async () => {
    await request(app).get('/api/advisor/history').set(auth());
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toMatch(/ORDER BY created_at DESC, id DESC LIMIT \$2/);
    expect(sql).toMatch(/\) recent ORDER BY created_at ASC, id ASC/);
  });
});

describe('categories', () => {
  it('returns an error instead of made-up categories', async () => {
    query.mockRejectedValue(new Error('down'));
    const res = await request(app).get('/api/categories').set(auth());
    expect(res.status).toBe(500);
  });
});

describe('administrator identity', () => {
  const previous = { ...process.env };
  afterEach(() => {
    process.env = { ...previous };
  });

  it('cannot be claimed through registration', async () => {
    process.env.ADMIN_EMAIL = 'boss@example.com';
    process.env.ADMIN_USERNAME = 'developer';
    const byEmail = await request(app).post('/api/auth/register')
      .send({ username: 'someone', email: 'Boss@example.com', password: 'longenough' });
    const byName = await request(app).post('/api/auth/register')
      .send({ username: 'Developer', email: 'x@example.com', password: 'longenough' });
    expect(byEmail.status).toBe(400);
    expect(byName.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('is not reachable with a password alone', async () => {
    process.env.ADMIN_EMAIL = 'boss@example.com';
    process.env.NODE_ENV = 'production';
    const res = await request(app).post('/api/auth/login').send({ password: 'whatever' });
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('cross-origin access', () => {
  it('allows the Android app origin and rejects unknown ones', async () => {
    const native = await request(app).post('/api/auth/logout').set('Origin', 'https://localhost');
    expect(native.status).toBe(200);
    expect(native.headers['access-control-allow-origin']).toBe('https://localhost');
    const other = await request(app).post('/api/auth/logout').set('Origin', 'https://evil.example');
    expect(other.status).toBe(403);
  });
});

describe('proxied deployments', () => {
  afterEach(() => {
    delete process.env.VERCEL;
    delete process.env.TRUST_PROXY;
    vi.doUnmock('../src/db/init');
    vi.resetModules();
  });

  it('rate limits each forwarded client separately', async () => {
    vi.resetModules();
    process.env.TRUST_PROXY = '1';
    const { app: proxied } = await import('../src/app');
    const attempt = (ip: string) =>
      request(proxied).post('/api/auth/login').set('X-Forwarded-For', ip).send({ password: 'no' });
    for (let i = 0; i < 20; i++) await attempt('203.0.113.1');
    expect((await attempt('203.0.113.1')).status).toBe(429);
    expect((await attempt('198.51.100.9')).status).toBe(401);
  });

  it('retries database initialization after a failure', async () => {
    vi.resetModules();
    const init = vi.fn().mockRejectedValueOnce(new Error('blip')).mockResolvedValue(undefined);
    vi.doMock('../src/db/init', () => ({ initializeDatabase: init }));
    process.env.VERCEL = '1';
    const { app: serverless } = await import('../src/app');
    expect((await request(serverless).post('/api/auth/logout')).status).toBe(503);
    expect((await request(serverless).post('/api/auth/logout')).status).toBe(200);
    expect(init).toHaveBeenCalledTimes(2);
  });
});
