import { describe, expect, it } from 'vitest';
import { calculateHealth } from './health';

// Same cases as server/tests/health.test.ts, so demo mode cannot drift unnoticed.
describe('demo health score', () => {
  const base = {
    income: 90000, spending: 60000, months: 3, debtPayments: 0, overdueBills: 0, cushion: 60000,
    limitsTotal: 0, limitsKept: 0,
  };

  it('matches the server', () => {
    expect(calculateHealth({ ...base, income: 0 }).score).toBeNull();
    expect(calculateHealth(base).score).toBe(100);
    expect(
      calculateHealth({ ...base, spending: 81000, debtPayments: 6000, overdueBills: 1, cushion: 40500 })
        .factors.map((f) => f.points),
    ).toEqual([15, 10, 5, 13]);
  });
});
