// The Overview's two views. Demo mode carries its own copy of the calculation,
// so every case runs it and the server's on the same input.
import { describe, expect, it } from 'vitest';
import { buildInsights, type InsightInput, type MoneyRow } from '../utils/insights.js';
import { buildInsights as onServer } from '../../../../server/src/services/insights';

const row = (date: string, type: MoneyRow['type'], amount: number, group: string | null = 'needs'): MoneyRow => ({
  date, type, amount, budget_group: type === 'income' ? null : group,
  category_id: type === 'income' ? 1 : group === 'savings' ? 3 : 2,
  name: type === 'income' ? 'Salary' : group === 'savings' ? 'Savings' : 'Groceries', icon: '', from_reserve: false, committed: false,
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
  bills: [{ due_date: '2026-12-19' }, { due_date: '2026-12-25' }, { due_date: null }],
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

  it('compares spending with the same day of the last period', () => {
    expect(current.previous_spending).toBe(3000);
    expect(current.categories).toEqual([{ name: 'Groceries', icon: '', amount: 4000, previous: 3000 }]);
  });

  it('names the spending limits that were passed, but not a passed savings limit', () => {
    expect(current.over_limit).toEqual([]);
    const limits = [
      { category_id: 2, amount: 3500, rollover: false, date: '2026-12-15' },
      { category_id: 3, amount: 100, rollover: false, date: '2026-12-15' },
    ];
    expect(build({ limits }).current.over_limit).toEqual([{ name: 'Groceries', icon: '', amount: 500, limit: 3500 }]);
  });

  it('does not compare with a period the records only partly cover', () => {
    expect(build({ rows: input.rows.slice(4) }).current.previous_spending).toBeNull();
  });
});

describe('joined pay periods', () => {
  const joined = ['2026-12-15'];

  it('takes the pair as one period and as a whole month', () => {
    // 30 November to 29 December, seen from January.
    const january = build({ joined, today: '2027-01-05' });
    expect(january.overall).toMatchObject({
      from: '2026-11-30', to: '2026-12-29', monthly_income: 30000, monthly_spending: 9000,
    });
    // One limit of the two counts, the later one, and it was passed.
    expect(january.health.factors.at(-1)).toMatchObject({ label: 'Staying within limits', points: 0 });
    expect(january.current.previous_spending, 'half as long, so not compared').toBeNull();
  });

  it('compares a pair only with another pair', () => {
    const today = '2026-12-20';
    expect(build({ joined, today }).current).toMatchObject({ previous_spending: null, over_limit: [{ amount: 3000 }] });
    const both = build({
      joined: ['2026-11-15', '2026-12-15'], today,
      rows: [row('2026-10-30', 'income', 9000), row('2026-11-02', 'expense', 700), ...input.rows],
    });
    // The first 21 days of each: 2 November and 20 November are the last pair's.
    expect(both.current.previous_spending).toBe(700);
  });

  it('is not misled when the records begin late in a pair', () => {
    const rows = [row('2026-12-18', 'income', 5000), row('2026-12-19', 'expense', 1000), row('2026-12-31', 'income', 15000)];
    expect(build({ joined, rows, today: '2027-01-05' }).overall).toMatchObject({ periods: 2, monthly_income: 5000 });
    expect(build({ joined, rows, today: '2027-01-20' }).overall).toMatchObject({ from: '2026-12-30', monthly_income: 30000 });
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

  it('adds up everything recorded, without averaging it', () => {
    const { recorded } = build({ rows: [...input.rows, row('2026-12-18', 'borrowed', 2500)] });
    expect(recorded).toEqual({ since: '2026-11-20', borrowed: 2500, categories: [{ name: 'Groceries', icon: '', amount: 9900 }] });
  });

  it('leaves recorded bills and debts out of the usual spending a day', () => {
    // 5,000 over the 15 days from 30 November.
    expect(build().overall.everyday_a_day).toBe(333.33);
    const rows = input.rows.map((r) => ({ ...r, committed: r.amount === 3000 }));
    expect(build({ rows }).overall.everyday_a_day).toBe(133.33);
  });

  it('estimates from the current period while none is complete', () => {
    const { overall, health } = build({ rows: input.rows.slice(4) });
    expect(overall).toMatchObject({ periods: 0, from: '2026-12-15', monthly_income: 30000 });
    expect(health.score).not.toBeNull();
  });

  it('goes by calendar months without paydays', () => {
    const { overall, months } = build({ paydays: [], today: '2027-01-05' });
    // Records began late in November, so December speaks for itself.
    expect(overall).toMatchObject({ periods: 1, from: '2026-12-01', to: '2026-12-31', monthly_income: 15000 });
    expect(months.map((m) => [m.start, m.income, m.expenses, m.saved])).toEqual([
      ['2026-11-01', 15000, 900, 0],
      ['2026-12-01', 15000, 9000, 1000],
    ]);
  });

  it('goes by a partial first month until there is a whole one', () => {
    expect(build({ paydays: [], today: '2026-12-20' }).overall).toMatchObject({ periods: 1, from: '2026-11-01' });
  });

  it('counts money lent as neither spending nor lost', () => {
    const entry = (type: 'lent' | 'repaid', amount: number) =>
      ({ ...row('2026-12-02', 'expense', amount), type, category_id: null, budget_group: null });
    const before = build();
    const rows = [...input.rows, entry('lent', 1000), entry('repaid', 400)];
    const after = build({ rows, moneyKept: input.moneyKept - 600, owedToUser: 600 });
    expect(after.overall.net_worth).toBe(before.overall.net_worth);
    expect(after.overall.monthly_spending).toBe(before.overall.monthly_spending);
    expect(after.overall.monthly_income).toBe(before.overall.monthly_income);
    expect(after.recorded).toEqual(before.recorded);
    expect(after.months).toEqual(before.months);
  });

  it('keeps borrowed money out of income and savings', () => {
    const loan = { ...row('2026-12-02', 'expense', 6000), type: 'borrowed' as const, category_id: null, budget_group: null };
    const [before, after] = [build(), build({ rows: [...input.rows, loan] })];
    expect(after.overall).toEqual({ ...before.overall, monthly_borrowed: 12000 });
    expect(after.current).toEqual(before.current);
    expect(after.health).toEqual(before.health);
    expect(after.months).toEqual(before.months);
  });

  it('has no score before there is income', () => {
    expect(build({ rows: [], paidOn: [] }).health).toEqual({ score: null, factors: [] });
  });
});
