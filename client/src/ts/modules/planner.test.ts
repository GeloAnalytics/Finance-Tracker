// The planning on the Budget page. Demo mode carries its own copy of the
// calculation, so every case runs it and the server's on the same input.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as client from '../utils/planner.js';
import * as server from '../../../../server/src/services/planner';
import type { PlanBill, PlanInput, PlanItem, PlanTransaction } from '../utils/planner.js';
import { todayString } from '../utils/date.js';

const bill = (id: number, name: string, amount: number, due_date: string | null, extra: Partial<PlanBill> = {}): PlanBill => ({
  id, item_type: 'bill', name, amount, due_date, category_id: null, status: 'pending',
  repeat_monthly: false, repeat_day: null, repeat_left: null, paid_transaction_id: null, ...extra,
});
let txId = 100;
const tx = (date: string, type: PlanTransaction['type'], amount: number, category_id: number | null = null, extra: Partial<PlanTransaction> = {}): PlanTransaction =>
  ({ id: txId++, date, type, amount, category_id, debt_id: null, is_salary: false, ...extra });
const salary = (date: string, amount: number) => tx(date, 'income', amount, 1, { is_salary: true });
const item = (name: string, amount: number, pay_slot: number | null = null): PlanItem => ({ id: txId++, name, amount, pay_slot });

const input = (extra: Partial<PlanInput> = {}): PlanInput => ({
  month: '2027-01',
  date: '2027-01-01',
  today: '2026-12-13',
  paydays: [],
  paidOn: [],
  items: [],
  bills: [],
  debts: [],
  debtCategory: null,
  excluded: [],
  transactions: [],
  limits: [],
  ...extra,
});

/** Runs the calculation both ways and checks they agree. */
function plan(data: PlanInput) {
  const here = client.buildPlan(data);
  expect(here).toEqual(server.buildPlan(data));
  return here;
}
const figures = (data: PlanInput) => plan(data).periods.map((p) => [p.income, p.bills, p.everyday, p.left]);

describe('the days a month covers', () => {
  const range = (month: string, paydays: number[], paidOn: string[] = []) => {
    const found = client.planRange(month, paydays, paidOn);
    expect(found).toEqual(server.planRange(month, paydays, paidOn));
    return found;
  };

  it('is the calendar month without paydays', () => {
    expect(range('2028-02', [])).toMatchObject({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('runs by pay when paydays are set', () => {
    const december = range('2026-12', [15, 30]);
    expect(december.periods).toEqual([
      { slot: 1, start: '2026-11-30', end: '2026-12-14' },
      { slot: 2, start: '2026-12-15', end: '2026-12-29' },
    ]);
    // The next month starts where this one ends.
    expect(range('2027-01', [15, 30]).from).toBe('2026-12-30');
  });

  it('leaves no gap or overlap from month to month', () => {
    for (const paydays of [[1], [10], [30], [5, 20], [15, 30]]) {
      let month = '2026-10';
      let before = range(month, paydays);
      for (let i = 0; i < 18; i++) {
        month = client.shiftMonth(month, 1);
        const next = range(month, paydays);
        expect(next.periods, `${paydays} ${month}`).toHaveLength(paydays.length);
        expect(Date.parse(next.from) - Date.parse(before.to), `${paydays} ${month}`).toBe(86_400_000);
        before = next;
      }
    }
  });

  it('files any day under the month of its pay period', () => {
    for (const [date, month] of [['2026-12-29', '2026-12'], ['2026-12-30', '2027-01'], ['2027-01-14', '2027-01']]) {
      expect(client.monthOf(date, [15, 30])).toBe(month);
      expect(server.monthOf(date, [15, 30])).toBe(month);
    }
    expect(client.monthOf('2026-12-30', [])).toBe('2026-12');
  });
});

describe('bills in the plan', () => {
  it('projects a monthly bill forward and stops when its payments run out', () => {
    const bills = [
      bill(1, 'Rent', 9000, '2026-12-31', { repeat_monthly: true, repeat_day: 31 }),
      bill(2, 'Phone loan', 1500, '2026-12-20', { repeat_monthly: true, repeat_left: 3 }),
      bill(3, 'Appliance', 700, '2026-12-20', { repeat_monthly: true, repeat_left: 1 }),
    ];
    const january = plan(input({ bills }));
    expect(january.lines.map((l) => [l.name, l.date])).toEqual([['Phone loan', '2027-01-20'], ['Rent', '2027-01-31']]);
    expect(january.periods[0].bills).toBe(10500);
    expect(plan(input({ bills, month: '2027-02' })).lines.map((l) => l.date)).toEqual(['2027-02-20', '2027-02-28']);
    // The third and last payment was February's.
    expect(plan(input({ bills, month: '2027-03' })).lines.map((l) => l.name)).toEqual(['Rent']);
  });

  it('charges an overdue bill to the period under way, and only that one', () => {
    const result = plan(input({
      month: '2026-12',
      paydays: [15, 30],
      bills: [
        bill(1, 'Water', 400, '2026-12-05', { status: 'completed' }),
        bill(2, 'Power', 2000, '2026-12-10'),
        bill(3, 'Old bill', 300, '2026-10-02'),
        bill(4, 'Shoes', 2500, null, { item_type: 'to_buy' }),
      ],
    }));
    expect(result.lines.map((l) => [l.name, l.status, l.slot])).toEqual([
      ['Old bill', 'overdue', 1], ['Water', 'paid', 1], ['Power', 'overdue', 1],
    ]);
    expect(result.periods.map((p) => p.bills)).toEqual([2700, 0]);
    expect(result.undated).toBe(1);
    // A month still to come does not carry it.
    expect(plan(input({ bills: [bill(3, 'Old bill', 300, '2026-10-02')] })).lines).toEqual([]);
  });

  it('adds debt minimums and lets a line be left out', () => {
    const debts = [
      { id: 7, name: 'Card', current_balance: 800, minimum_payment: 1000, due_date: 30, is_active: true },
      { id: 8, name: 'Paid off', current_balance: 0, minimum_payment: 500, due_date: 1, is_active: false },
    ];
    const result = plan(input({ paydays: [15, 30], debts }));
    // Only what is left is owed, due on the 30th within 30 December to 29 January.
    expect(result.lines).toMatchObject([{ name: 'Card', amount: 800, date: '2026-12-30', slot: 1 }]);
    const without = plan(input({ paydays: [15, 30], debts, excluded: [{ source: 'debt', ref_id: 7 }] }));
    expect(without.lines[0].excluded).toBe(true);
    expect(without.periods[0].bills).toBe(0);
  });
});

describe('what is coming in', () => {
  const paid = {
    paydays: [15, 30],
    paidOn: ['2026-10-30', '2026-11-13', '2026-11-30'],
    transactions: [salary('2026-10-30', 14000), salary('2026-11-13', 15000), salary('2026-11-30', 16000)],
  };

  it('expects each payday’s last salary without anything typed', () => {
    const january = plan(input(paid));
    // The period from 30 December is paid like earlier ones on the 30th.
    expect(january.periods.map((p) => [p.income, p.estimated])).toEqual([[16000, 16000], [15000, 15000]]);
  });

  it('lets a salary line replace the estimate, and adds other income to it', () => {
    const other = plan(input({ ...paid, items: [item('Freelance', 5000, 1)] }));
    expect(other.periods[0]).toMatchObject({ income: 21000, estimated: 16000 });
    const raise = plan(input({ ...paid, items: [item('salary', 18000, 1), item('Freelance', 5000, 1)] }));
    expect(raise.periods.map((p) => [p.income, p.estimated])).toEqual([[23000, 0], [15000, 15000]]);
  });

  it('counts what has arrived once, whether or not it was expected', () => {
    const now = {
      ...paid, month: '2026-12', date: '2026-12-13',
      transactions: [...paid.transactions, tx('2026-12-02', 'income', 700)],
    };
    // Salary of 16,000 is in, with 700 besides.
    expect(plan(input(now)).periods[0]).toMatchObject({ income: 16700, received: 16700, estimated: 0 });
    // Expected 5,000 of other income, of which 700 has come.
    expect(plan(input({ ...now, items: [item('Bonus', 5000, 1)] })).periods[0].income).toBe(21000);
    // A period that is over had what it had, whatever was expected.
    expect(plan(input({ ...now, today: '2027-02-01', items: [item('Bonus', 5000, 1)] })).periods[0].income).toBe(16700);
  });
});

describe('totals', () => {
  it('counts a bill once when its category also has a limit', () => {
    const data = input({
      items: [item('Salary', 20000)],
      bills: [bill(1, 'Power', 2000, '2027-01-05', { category_id: 2 }), bill(2, 'Rent', 9000, '2027-01-01', { category_id: 3 })],
      limits: [{ category_id: 2, amount: 6000, date: '2027-01-01' }, { category_id: 3, amount: 5000, date: '2027-01-01' }],
    });
    // 4,000 of the first limit is left for everyday spending; rent fills the second.
    expect(figures(data)).toEqual([[20000, 11000, 4000, 5000]]);
  });

  it('lets a limit on debt payments cover the debts', () => {
    const data = input({
      debtCategory: 6,
      debts: [{ id: 7, name: 'Card', current_balance: 9000, minimum_payment: 1000, due_date: 15, is_active: true }],
      limits: [{ category_id: 6, amount: 1500, date: '2027-01-01' }],
    });
    // 1,000 of the limit is the minimum already listed; 500 is extra payment.
    expect(figures(data)).toEqual([[0, 1000, 500, -1500]]);
  });

  it('splits what is not tied to a pay period, to the centavo', () => {
    const result = figures(input({
      paydays: [15, 30],
      items: [item('Salary', 10000, 1), item('Salary', 12000, 2), item('Rent from a room', 1000.01)],
      bills: [bill(1, 'Rent', 9000, '2027-01-05')],
      limits: [{ category_id: 2, amount: 3000, date: '2027-01-15' }],
    }));
    expect(result).toEqual([[10500.01, 9000, 0, 1500.01], [12500, 0, 3000, 9500]]);
  });
});

describe('filling in limits', () => {
  it('uses the usual spending outside bills, and adds the bills due', () => {
    const rent = tx('2026-11-02', 'expense', 9000, 3);
    const data = input({
      paydays: [15, 30],
      bills: [
        bill(1, 'Rent', 9000, '2026-11-02', { status: 'completed', paid_transaction_id: rent.id, category_id: 3 }),
        bill(2, 'Power', 2000, '2027-01-05', { category_id: 2 }),
      ],
      limits: [{ category_id: 5, amount: 100, date: '2026-12-30' }],
      transactions: [
        rent,
        tx('2026-10-05', 'expense', 3000, 2),
        tx('2026-11-05', 'expense', 5000, 2),
        tx('2026-11-06', 'expense', 800, 5),
        tx('2026-11-07', 'expense', 1000, 4, { debt_id: 7 }),
        tx('2026-12-05', 'expense', 99999, 2),
      ],
    });
    const limits = client.usualLimits(data);
    expect(limits).toEqual(server.usualLimits(data));
    // 8,000 over two finished months is 4,000 a month, 2,000 a period, plus the power bill.
    expect(limits).toEqual([{ category_id: 2, amount: 4000, date: '2026-12-30' }]);
  });
});

describe('planning in demo mode', () => {
  beforeEach(async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    (await import('../demo/mock-store')).getDemoData().sections = {};
  });

  const nextMonth = () => `${client.shiftMonth(todayString().slice(0, 7), 1)}-10`;

  it('follows a bill from the bills page and fills in limits', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const date = nextMonth();
    const before = (await mockApi.getPlan(date)).periods[0];
    const added = await mockApi.createBill({ item_type: 'bill', name: 'Fibre', amount: 1700, due_date: date });
    const after = (await mockApi.getPlan(date)).periods[0];
    expect(after.bills).toBe(before.bills + 1700);
    expect(after.left).toBe(before.left - 1700);

    await mockApi.setPlanExcluded({ month: date.slice(0, 7), source: 'bill', ref_id: added.id, excluded: true });
    expect((await mockApi.getPlan(date)).periods[0].bills).toBe(before.bills);

    const { added: count } = await mockApi.fillLimits(date);
    expect(count).toBeGreaterThan(0);
    expect((await mockApi.getBudgets(date)).data.length).toBeGreaterThanOrEqual(count);
    expect((await mockApi.fillLimits(date)).added).toBe(0);
  });

  it('keeps expected income, and takes it away again', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const date = nextMonth();
    const month = date.slice(0, 7);
    const line = await mockApi.createPlanItem({ month, name: 'Salary', amount: 45000 });
    expect((await mockApi.getPlan(date)).periods[0].income).toBe(45000);
    await mockApi.updatePlanItem(line.id, { amount: 47000 });
    expect((await mockApi.getPlan(date)).periods[0].income).toBe(47000);
    await mockApi.deletePlanItem(line.id);
    expect((await mockApi.getPlan(date)).items).toEqual([]);
  });

  it('projects a monthly bill added in the demo', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const date = `${client.shiftMonth(todayString().slice(0, 7), 2)}-10`;
    await mockApi.createBill({ item_type: 'bill', name: 'Water', amount: 450, due_date: todayString(), repeat_monthly: true });
    const water = (await mockApi.getPlan(date)).lines.filter((l) => l.name === 'Water');
    expect(water).toMatchObject([{ amount: 450, status: 'due' }]);
  });

  it('keeps a bill left out after it is paid and repeats', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const date = nextMonth();
    const added = await mockApi.createBill({
      item_type: 'bill', name: 'Gym', amount: 900, due_date: todayString(), repeat_monthly: true,
    });
    await mockApi.setPlanExcluded({ month: date.slice(0, 7), source: 'bill', ref_id: added.id, excluded: true });
    await mockApi.payOrBuyItem(added.id, false);
    const gym = (await mockApi.getPlan(date)).lines.find((l) => l.name === 'Gym');
    expect(gym).toMatchObject({ excluded: true });
  });
});
