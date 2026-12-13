import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../src/db/connection', () => ({ default: { query, connect: vi.fn() } }));

import { app } from '../src/app';
import { calculateHealth, HealthInput } from '../src/services/health';
import { userIdOf } from '../src/utils/user';

const token = (claims: object) => ({
  Authorization: `Bearer ${jwt.sign(claims, 'test-secret-for-vitest')}`,
});

const base: HealthInput = {
  income: 90000, spending: 60000, months: 3, debtPayments: 0, overdueBills: 0, cushion: 60000,
  limitsTotal: 0, limitsKept: 0,
};
const points = (input: Partial<HealthInput>) =>
  calculateHealth({ ...base, ...input }).factors.map(f => f.points);

beforeEach(() => query.mockReset().mockResolvedValue({ rows: [] }));

describe('financial health score', () => {
  it('has nothing to score without income', () => {
    expect(calculateHealth({ ...base, income: 0 })).toEqual({ score: null, factors: [] });
  });

  it('gives full marks for saving, no debt, no overdue bills and three months kept', () => {
    const result = calculateHealth(base);
    expect(result.score).toBe(100);
    expect(result.factors.every(f => !f.next)).toBe(true);
  });

  it('scores low for overspending with heavy debt and overdue bills', () => {
    const result = calculateHealth({ ...base, spending: 120000, debtPayments: 15000, overdueBills: 3, cushion: 0 });
    expect(result.score).toBe(0);
    expect(result.factors.every(f => f.next)).toBe(true);
  });

  it('scales each part rather than jumping between steps', () => {
    // 10% saved, debt payments at 20% of income, one overdue bill, 1.5 months kept
    expect(points({ spending: 81000, debtPayments: 6000, overdueBills: 1, cushion: 40500 })).toEqual([15, 10, 5, 13]);
  });

  it('says what would earn full marks', () => {
    const [savings, , , cushion] = calculateHealth({ ...base, spending: 81000, cushion: 40500 }).factors;
    expect(savings.next).toContain('₱3,000 less spending a month');
    expect(cushion.next).toContain('₱40,500 more kept');
  });

  it('counts budget limits only when there are some', () => {
    expect(points({})).toHaveLength(4);
    const result = calculateHealth({ ...base, limitsTotal: 4, limitsKept: 3 });
    expect(result.factors.at(-1)).toMatchObject({ label: 'Staying within limits', points: 8, max: 10 });
    expect(result.score).toBe(98);
  });

  it('treats one of two paydays as half a month', () => {
    expect(points({ income: 15000, spending: 10000, months: 0.5, debtPayments: 6000 })[1]).toBe(10);
  });
});

describe('queries require a signed-in account', () => {
  it('refuses to hand out an id when there is none', () => {
    expect(() => userIdOf({} as any)).toThrow();
    expect(() => userIdOf({ user: { id: NaN } } as any)).toThrow();
    expect(userIdOf({ user: { id: 7 } } as any)).toBe(7);
  });

  it('rejects a validly signed token that names no account', async () => {
    for (const claims of [{ username: 'nobody' }, { sub: 0 }, { sub: 'abc' }]) {
      const res = await request(app).delete('/api/advisor/history').set(token(claims));
      expect(res.status).toBe(401);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('only clears the caller’s own chat history', async () => {
    await request(app).delete('/api/advisor/history').set(token({ sub: 4 }));
    expect(query).toHaveBeenCalledWith('DELETE FROM chat_messages WHERE user_id = $1', [4]);
  });
});
