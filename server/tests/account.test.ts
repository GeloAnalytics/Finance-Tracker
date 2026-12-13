import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', async () => {
  await vi.importActual('../src/db/connection');
  return { default: { query } };
});

import { app } from '../src/app';

const SECRET = 'test-secret-for-vitest';
let hash = '';
let role = 'user';
let nextUser = 10;

// Each test signs in as a fresh account, so per-account rate limits never carry over.
let userId = 0;
const auth = () => ({
  Authorization: `Bearer ${jwt.sign({ sub: userId, username: 'maria', email: 'maria@example.com', role: 'user' }, SECRET)}`,
});
const calls = (pattern: RegExp) => query.mock.calls.filter(([text]) => pattern.test(String(text)));

beforeAll(async () => {
  hash = await bcrypt.hash('right-password', 4);
});

beforeEach(() => {
  userId = nextUser++;
  role = 'user';
  query.mockReset().mockImplementation(async (text: string) => {
    if (/SELECT password_hash, role FROM users/.test(text)) return { rows: [{ password_hash: hash, role }] };
    if (/FROM users WHERE id/.test(text)) return { rows: [{ id: userId, username: 'maria', email: 'maria@example.com', role, created_at: '2026-01-01' }] };
    if (/FROM transactions/.test(text)) return { rows: [{ id: 1, user_id: userId, amount: 500 }] };
    return { rows: [] };
  });
});

describe('account settings', () => {
  it('requires a session', async () => {
    expect((await request(app).get('/api/account/export')).status).toBe(401);
    expect((await request(app).post('/api/account/logout-all')).status).toBe(401);
  });

  describe('export', () => {
    it('returns every table of the account as a JSON download', async () => {
      const res = await request(app).get('/api/account/export').set(auth());
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="oneharbor-export-\d{4}-\d{2}-\d{2}\.json"/);
      expect(res.body).toMatchObject({ format: 'oneharbor-export', version: 1, account: { username: 'maria' } });
      expect(res.body.transactions).toEqual([{ id: 1, user_id: userId, amount: 500 }]);
      for (const table of ['budgets', 'user_budget_allocations', 'bills_and_items', 'debts', 'savings_goals', 'chat_messages',
        'grocery_items', 'tasks', 'dishes', 'dish_ingredients', 'meal_plan_entries',
        'notes', 'note_attachments', 'plan_items', 'plan_exclusions']) {
        expect(res.body[table], table).toEqual([]);
      }
    });

    it('reads only this account and never the password hash', async () => {
      await request(app).get('/api/account/export').set(auth());
      for (const [text, params] of query.mock.calls) {
        expect(String(text)).not.toMatch(/password_hash|SELECT \* FROM users/);
        expect(params).toEqual([userId]);
      }
    });
  });

  describe('change password', () => {
    const change = (body: object) => request(app).post('/api/account/password').set(auth()).send(body);

    it('refuses a wrong current password with 400, which does not sign the user out', async () => {
      const res = await change({ current_password: 'wrong', new_password: 'new-password-1' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/current password is incorrect/);
      expect(calls(/UPDATE users/)).toHaveLength(0);
    });

    it('refuses a short or unchanged new password', async () => {
      expect((await change({ current_password: 'right-password', new_password: 'short' })).status).toBe(400);
      const same = await change({ current_password: 'right-password', new_password: 'right-password' });
      expect(same.status).toBe(400);
      expect(same.body.error).toMatch(/different/);
    });

    it('saves the new password, ends every older session, and keeps this device signed in', async () => {
      const before = Math.floor(Date.now() / 1000);
      const res = await change({ current_password: 'right-password', new_password: 'new-password-1' });
      expect(res.status).toBe(200);

      const updates = calls(/UPDATE users SET password_hash/);
      expect(updates).toHaveLength(1);
      const [, [id, newHash, validAfter]] = updates[0];
      expect(id).toBe(userId);
      expect(await bcrypt.compare('new-password-1', newHash)).toBe(true);
      expect(String(updates[0][0])).toMatch(/sessions_valid_after = TO_TIMESTAMP\(\$3\)/);
      expect(validAfter).toBeGreaterThanOrEqual(before);

      const fresh = jwt.decode(res.body.token) as jwt.JwtPayload;
      expect(fresh.sub).toBe(userId);
      expect(fresh.iat).toBeGreaterThanOrEqual(validAfter);
      expect(res.headers['set-cookie']?.[0]).toMatch(/fw_token=ey/);
    });

    it('limits password attempts per account', async () => {
      for (let i = 0; i < 10; i++) await change({ current_password: 'wrong', new_password: 'new-password-1' });
      expect((await change({ current_password: 'right-password', new_password: 'new-password-1' })).status).toBe(429);
    });
  });

  it('signs out everywhere, this session included', async () => {
    const res = await request(app).post('/api/account/logout-all').set(auth());
    expect(res.status).toBe(200);
    expect(calls(/UPDATE users SET sessions_valid_after = TO_TIMESTAMP\(\$2\)/)[0][1][0]).toBe(userId);
    expect(res.headers['set-cookie']?.[0]).toMatch(/fw_token=;/);
  });

  describe('delete', () => {
    const remove = (body: object) => request(app).delete('/api/account').set(auth()).send(body);

    it('needs the password', async () => {
      expect((await remove({})).status).toBe(400);
      expect((await remove({ password: 'wrong' })).status).toBe(400);
      expect(calls(/DELETE FROM users/)).toHaveLength(0);
    });

    it('refuses administrator accounts', async () => {
      role = 'admin';
      const res = await remove({ password: 'right-password' });
      expect(res.status).toBe(403);
      expect(calls(/DELETE FROM users/)).toHaveLength(0);
    });

    it('deletes the account and signs it out', async () => {
      const res = await remove({ password: 'right-password' });
      expect(res.status).toBe(200);
      const deletes = calls(/DELETE FROM users WHERE id = \$1 AND role <> 'admin'/);
      expect(deletes).toHaveLength(1);
      expect(deletes[0][1]).toEqual([userId]);
      expect(res.headers['set-cookie']?.[0]).toMatch(/fw_token=;/);
    });
  });
});
