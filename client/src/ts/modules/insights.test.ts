// The Overview's two views. Demo mode carries its own copy of the calculation,
// so every case runs it and the server's on the same input.
import { describe, expect, it } from 'vitest';
import { buildInsights, type InsightInput, type MoneyRow } from '../utils/insights.js';
import { buildInsights as onServer } from '../../../../server/src/services/insights';

const row = (date: string, type: MoneyRow['type'], amount: number, group: string | null = 'needs'): MoneyRow => ({
  date, type, amount, budget_group: type === 'income' ? null : group,
  category_id: type === 'income' ? 1 : group === 'savings' ? 3 : 2,
  name: type === 'income' ? 'Salary' : group === 'savings' ? 'Savings' : 'Groceries', icon: '', from_reserve: false,
});

const input: InsightInput = {
  today: '2026-12-20',
  paydays: [15, 30],
  paidOn: ['2026-11-30', '2026-12-15'],
  rows: [
    // Records start part-way through a period, without the pay that funded it.
    row('2026-11-20', 'expense', 900),
    row('2026-11-30', 'income', 15000),
    row('2026-12-01', 'expense', 3000),
    row('2026-12-10', 'expense', 2000),
    row('2026-12-15', 'income', 15000),
    row('2026-12-16', 'expense', 4000),
    row('2026-12-16', 'expense', 1000, 'savings'),
  ],
  limits: [
    { category_id: 2, amount: 4000, rollover: false, date: '2026-11-30' },
    { category_id: 2, amount: 6000, rollover: false, date: '2026-12-15' },
  ],
  balance: 20000,
  setAside: 2000,
  bills: [{ amount: 300, due_date: '2026-12-19' }, { amount: 500, due_date: '2026-12-25' }, { amount: 700, due_date: null }],
  debtPayments: 3000,
  totalDebt: 50000,
  moneyKept: 22000,
};

const build = (changes: Partial<InsightInput> = {}) => {
  const given = { ...input, ...changes };
  const result = buildInsights(given);
  expect(result).toEqual(onServer(given));
  return result;
};

describe('the current period', () => {
  const { current } = build();

  it('counts what is left of this pay and what a day can take', () => {
    expect(current).toMatchObject({ days: 15, day: 6, days_left: 10, left: 10000, per_day: 1770, bills_before_next: 500 });
  });

  it('compares spending with the same day of the last period', () => {
    expect(current.previous_spending).toBe(3000);
    expect(current.categories).toEqual([{ name: 'Groceries', icon: '', amount: 4000, previous: 3000 }]);
    expect(current.limits).toEqual({ total: 6000, spent: 4000 });
  });

  it('does not compare with a period the records only partly cover', () => {
    expect(build({ rows: input.rows.slice(4) }).current.previous_spending).toBeNull();
  });
});

describe('the big picture', () => {
  it('looks at complete periods, leaving out a first one with no income', () => {
    const { overall, health } = build();
    expect(overall).toMatchObject({
      periods: 1, from: '2026-11-30', to: '2026-12-14',
      // One of two paydays is half a month.
      monthly_income: 30000, monthly_spending: 10000, net_worth: -28000, debt_share: 0.1,
      earlier_monthly_spending: null,
    });
    expect(overall.categories).toEqual([{ name: 'Groceries', icon: '', amount: 10000 }]);
    // The limit of 4,000 was passed, so that factor earns nothing.
    expect(health.factors.at(-1)).toMatchObject({ label: 'Staying within limits', points: 0 });
  });

  it('estimates from the current period while none is complete', () => {
    const { overall, health } = build({ rows: input.rows.slice(4) });
    expect(overall).toMatchObject({ periods: 0, from: '2026-12-15', monthly_income: 30000 });
    expect(health.score).not.toBeNull();
  });

  it('goes by calendar months without paydays', () => {
    const { overall, months } = build({ paydays: [], today: '2027-01-05' });
    // November had no income until the 30th, so it counts from there.
    expect(overall).toMatchObject({ periods: 2, from: '2026-11-01', to: '2026-12-31', monthly_income: 15000 });
    expect(months.map((m) => [m.start, m.income, m.expenses, m.saved])).toEqual([
      ['2026-11-01', 15000, 900, 0],
      ['2026-12-01', 15000, 9000, 1000],
    ]);
  });

  it('has no score before there is income', () => {
    expect(build({ rows: [], paidOn: [] }).health).toEqual({ score: null, factors: [] });
  });
});
