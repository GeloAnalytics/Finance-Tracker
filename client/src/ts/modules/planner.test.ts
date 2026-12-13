// The month-ahead planner. Demo mode carries its own copy of the calculation,
// so every case runs it and the server's on the same input.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as client from '../utils/planner.js';
import * as server from '../../../../server/src/services/planner';
import type { PlanBill, PlanInput, PlanTransaction } from '../utils/planner.js';
import { todayString } from '../utils/date.js';

const bill = (id: number, name: string, amount: number, due_date: string | null, extra: Partial<PlanBill> = {}): PlanBill => ({
  id, item_type: 'bill', name, amount, due_date, category_id: null, status: 'pending',
  repeat_monthly: false, repeat_day: null, repeat_left: null, paid_transaction_id: null, ...extra,
});
let txId = 100;
const tx = (date: string, type: PlanTransaction['type'], amount: number, category_id: number | null = null, extra: Partial<PlanTransaction> = {}): PlanTransaction =>
  ({ id: txId++, date, type, amount, category_id, debt_id: null, is_salary: false, ...extra });

const input = (extra: Partial<PlanInput> = {}): PlanInput => ({
  month: '2027-01',
  today: '2026-12-13',
  paydays: [],
  paidOn: [],
  items: [],
  previousItems: 0,
  bills: [],
  debts: [],
  excluded: [],
  transactions: [],
  ...extra,
});

/** Runs the calculation both ways and checks they agree. */
function plan(data: PlanInput) {
  const here = client.buildPlan(data);
  expect(here).toEqual(server.buildPlan(data));
  return here;
}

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
});

describe('bills in the plan', () => {
  it('projects a monthly bill forward and stops when its payments run out', () => {
    const bills = [
      bill(1, 'Rent', 9000, '2026-12-31', { repeat_monthly: true, repeat_day: 31 }),
      bill(2, 'Phone loan', 1500, '2026-12-20', { repeat_monthly: true, repeat_left: 3 }),
      bill(3, 'Appliance', 700, '2026-12-20', { repeat_monthly: true, repeat_left: 1 }),
    ];
    const january = plan(input({ bills }));
    expect(january.lines.map((l) => [l.name, l.date, l.upcoming])).toEqual([
      ['Phone loan', '2027-01-20', true],
      ['Rent', '2027-01-31', true],
    ]);
    expect(january.totals.bills).toBe(10500);
    expect(plan(input({ bills, month: '2027-02' })).lines.map((l) => l.date)).toEqual(['2027-02-20', '2027-02-28']);
    // The third and last payment was February's.
    expect(plan(input({ bills, month: '2027-03' })).lines.map((l) => l.name)).toEqual(['Rent']);
  });

  it('shows what is paid and what is late, and keeps older debts apart', () => {
    const result = plan(input({
      month: '2026-12',
      bills: [
        bill(1, 'Water', 400, '2026-12-05', { status: 'completed' }),
        bill(2, 'Power', 2000, '2026-12-10'),
        bill(3, 'Old bill', 300, '2026-10-02'),
        bill(4, 'Shoes', 2500, null, { item_type: 'to_buy' }),
      ],
    }));
    expect(result.lines.map((l) => [l.name, l.status])).toEqual([['Water', 'paid'], ['Power', 'overdue']]);
    expect(result.unpaid_earlier).toEqual({ count: 1, total: 300 });
    expect(result.undated).toBe(1);
    expect(result.actual?.bills_paid).toBe(400);
  });

  it('adds debt minimums and lets a line be left out', () => {
    const debts = [
      { id: 7, name: 'Card', current_balance: 800, minimum_payment: 1000, due_date: 30, is_active: true },
      { id: 8, name: 'Paid off', current_balance: 0, minimum_payment: 500, due_date: 1, is_active: false },
    ];
    const result = plan(input({ paydays: [15, 30], debts, excluded: [] }));
    // Only what is left is owed, due on the 30th within 30 December to 29 January.
    expect(result.lines).toMatchObject([{ name: 'Card', amount: 800, date: '2026-12-30', slot: 1 }]);
    const without = plan(input({ paydays: [15, 30], debts, excluded: [{ source: 'debt', ref_id: 7 }] }));
    expect(without.lines[0].excluded).toBe(true);
    expect(without.totals.bills).toBe(0);
  });
});

describe('totals', () => {
  it('splits what is not tied to a pay period, to the centavo', () => {
    const result = plan(input({
      paydays: [15, 30],
      items: [
        { id: 1, kind: 'income', name: 'Pay', category_id: null, amount: 10000, pay_slot: 1 },
        { id: 2, kind: 'income', name: 'Pay', category_id: null, amount: 12000, pay_slot: 2 },
        { id: 3, kind: 'expense', name: 'Food', category_id: 2, amount: 1000.01, pay_slot: null },
      ],
      bills: [bill(1, 'Rent', 9000, '2027-01-05', { category_id: 2 })],
    }));
    expect(result.totals).toEqual({ income: 22000, bills: 9000, spending: 1000.01, left: 11999.99 });
    expect(result.periods.map((p) => [p.bills, p.spending, p.left])).toEqual([[9000, 500.01, 499.99], [0, 500, 11500]]);
  });

  it('counts spending against the plan without the bills paid', () => {
    const paid = tx('2026-12-02', 'expense', 2000, 2);
    const result = plan(input({
      month: '2026-12',
      items: [{ id: 1, kind: 'expense', name: '', category_id: 2, amount: 6000, pay_slot: null }],
      bills: [bill(1, 'Power', 2000, '2026-12-02', { status: 'completed', paid_transaction_id: paid.id, category_id: 2 })],
      transactions: [
        paid,
        tx('2026-12-03', 'expense', 750, 2),
        tx('2026-12-04', 'expense', 90, 5),
        tx('2026-12-05', 'expense', 1000, null, { debt_id: 7 }),
        tx('2026-12-01', 'income', 15000),
      ],
    }));
    expect(result.categories).toEqual([{ category_id: 2, planned: 6000, bills: 2000, actual: 750 }]);
    expect(result.actual).toEqual({ income: 15000, bills_paid: 2000, spending: 840, unplanned: 90 });
  });
});

describe('filling in and using a plan', () => {
  const salary = { is_salary: true };
  const history = input({
    paydays: [15, 30],
    paidOn: ['2026-10-30', '2026-11-13', '2026-11-30'],
    transactions: [
      tx('2026-10-30', 'income', 14000, 1, salary),
      tx('2026-11-13', 'income', 15000, 1, salary),
      tx('2026-11-30', 'income', 16000, 1, salary),
      tx('2026-10-05', 'expense', 3000, 2),
      tx('2026-11-05', 'expense', 5000, 2),
      tx('2026-12-05', 'expense', 99999, 2),
    ],
  });

  it('suggests each payday’s last salary and the usual spending', () => {
    const limits = [{ category_id: 2, amount: 100 }, { category_id: 4, amount: 250 }];
    const added = client.suggestItems(history, limits);
    expect(added).toEqual(server.suggestItems(history, limits));
    // The period from 30 December is paid like earlier ones on the 30th.
    expect(added.filter((i) => i.kind === 'income')).toMatchObject([
      { amount: 16000, pay_slot: 1 },
      { amount: 15000, pay_slot: 2 },
    ]);
    // Two months of history; this month is not finished, so it does not count.
    expect(added.filter((i) => i.kind === 'expense').map((i) => [i.category_id, i.amount])).toEqual([[2, 4000], [4, 500]]);
    const again = client.suggestItems({ ...history, items: added.map((item, id) => ({ ...item, id })) }, limits);
    expect(again).toEqual([]);
  });

  it('copies only the lines a month does not have', () => {
    const before = [
      { id: 1, kind: 'expense' as const, name: 'Food', category_id: 2, amount: 100, pay_slot: null },
      { id: 2, kind: 'expense' as const, name: 'Gifts', category_id: null, amount: 200, pay_slot: null },
    ];
    const now = [{ id: 9, kind: 'expense' as const, name: 'food', category_id: 2, amount: 500, pay_slot: null }];
    expect(client.itemsToCopy(before, now)).toEqual(server.itemsToCopy(before, now));
    expect(client.itemsToCopy(before, now)).toEqual([{ kind: 'expense', name: 'Gifts', category_id: null, amount: 200, pay_slot: null }]);
  });

  it('turns planned spending into limits per pay period, bills included', () => {
    const data = input({
      paydays: [15, 30],
      items: [{ id: 1, kind: 'expense', name: '', category_id: 2, amount: 6000, pay_slot: null }],
      bills: [bill(1, 'Power', 2000, '2027-01-05', { category_id: 2 })],
    });
    const limits = client.planLimits(data);
    expect(limits).toEqual(server.planLimits(data));
    expect(limits).toEqual([
      { category_id: 2, amount: 5000, date: '2026-12-30' },
      { category_id: 2, amount: 3000, date: '2027-01-15' },
    ]);
    // A period that has ended is left as it was.
    expect(client.planLimits({ ...data, today: '2027-01-20' }).map((l) => l.date)).toEqual(['2027-01-15']);
  });
});

describe('the planner in demo mode', () => {
  beforeEach(async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    (await import('../demo/mock-store')).getDemoData().sections = {};
  });

  it('follows a bill from the bills page and sets limits from the plan', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const month = client.shiftMonth(todayString().slice(0, 7), 1);
    const before = await mockApi.getPlan(month);
    const added = await mockApi.createBill({ item_type: 'bill', name: 'Fibre', amount: 1700, due_date: `${month}-08` });
    const after = await mockApi.getPlan(month);
    expect(after.totals.bills).toBe(before.totals.bills + 1700);
    expect(after.totals.left).toBe(before.totals.left - 1700);

    await mockApi.setPlanExcluded({ month, source: 'bill', ref_id: added.id, excluded: true });
    expect((await mockApi.getPlan(month)).totals.bills).toBe(before.totals.bills);

    const { saved } = await mockApi.applyPlanLimits(month);
    expect(saved).toBeGreaterThan(0);
    const budgets = await mockApi.getBudgets(`${month}-10`);
    expect(budgets.data.find((b) => b.category_id === 9)?.amount).toBe(2500);
  });

  it('projects a monthly bill added in the demo', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const month = client.shiftMonth(todayString().slice(0, 7), 2);
    await mockApi.createBill({ item_type: 'bill', name: 'Water', amount: 450, due_date: todayString(), repeat_monthly: true });
    const water = (await mockApi.getPlan(month)).lines.filter((l) => l.name === 'Water');
    expect(water).toMatchObject([{ amount: 450, upcoming: true }]);
  });

  it('keeps a bill left out after it is paid and repeats', async () => {
    const { mockApi } = await import('../demo/mock-api');
    const month = client.shiftMonth(todayString().slice(0, 7), 1);
    const added = await mockApi.createBill({
      item_type: 'bill', name: 'Gym', amount: 900, due_date: todayString(), repeat_monthly: true,
    });
    await mockApi.setPlanExcluded({ month, source: 'bill', ref_id: added.id, excluded: true });
    await mockApi.payOrBuyItem(added.id, false);
    const gym = (await mockApi.getPlan(month)).lines.find((l) => l.name === 'Gym');
    expect(gym).toMatchObject({ excluded: true });
  });
});
