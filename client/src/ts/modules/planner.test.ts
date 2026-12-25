// The planning on the Budget page. Demo mode carries its own copy of the
// calculation, so every case runs it and the server's on the same input.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as client from '../utils/planner.js';
import * as server from '../../../../server/src/services/planner';
import * as periods from '../utils/budget-math.js';
import * as serverPeriods from '../../../../server/src/services/budget-math';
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

  it('expects the second salary of a month that runs from the 15th', () => {
    const monthly = {
      paydays: [15], paidOn: ['2026-10-15', '2026-10-30', '2026-11-13'], month: '2026-11', date: '2026-11-13',
      transactions: [salary('2026-10-15', 11000), salary('2026-10-30', 12000), salary('2026-11-13', 11500)],
    };
    const [november] = plan(input({ ...monthly, today: '2026-11-20' })).periods;
    expect(november).toMatchObject({
      start: '2026-11-13', end: '2026-12-14', received: 11500, salary: 11500, estimated: 12000, income: 23500,
    });
    const next = { ...monthly, month: '2026-12', date: '2026-12-15', today: '2026-11-20' };
    expect(plan(input(next)).periods[0]).toMatchObject({ estimated: 23500 });
    // Once its day has passed, it is no longer counted on.
    expect(plan(input({ ...monthly, today: '2026-12-02' })).periods[0]).toMatchObject({ estimated: 0, income: 11500 });
    // Recorded ahead, it is not expected twice.
    const ahead = { ...monthly, today: '2026-11-20', transactions: [...monthly.transactions, salary('2026-11-30', 12500)] };
    expect(plan(input(ahead)).periods[0]).toMatchObject({ received: 24000, estimated: 0 });
  });

  it('does not take borrowing more on a debt for a payment', () => {
    const debts = [{ id: 7, name: 'Loan', current_balance: 9000, minimum_payment: 1000, due_date: 20, is_active: true }];
    const borrowed = { ...tx('2026-12-02', 'income', 5000), type: 'borrowed' as const, debt_id: 7 };
    const result = plan(input({ debts, transactions: [borrowed] }));
    expect(result.lines[0]).toMatchObject({ name: 'Loan', status: 'due', amount: 1000 });
    expect(result.periods[0].received).toBe(0);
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

describe('two pay periods joined into one', () => {
  const paydays = [15, 30];
  const joined = ['2026-12-30'];
  const paid = (extra: PlanTransaction[] = []) => {
    const transactions = [salary('2026-11-13', 11000), salary('2026-11-30', 12000), ...extra];
    return { paydays, joined, paidOn: transactions.map((t) => t.date), transactions, today: '2026-12-20' };
  };
  const december = { month: '2026-12', date: '2026-12-20' };

  it('runs to the end of the second, and leaves the others alone', () => {
    const at = (date: string, list = joined) => {
      const found = periods.periodAt(date, paydays, [], list);
      expect(found).toEqual(serverPeriods.periodAt(date, paydays, [], list));
      return [found.start, found.end];
    };
    for (const day of ['2026-12-15', '2026-12-30', '2027-01-14']) expect(at(day)).toEqual(['2026-12-15', '2027-01-14']);
    expect(at('2026-12-14')).toEqual(['2026-11-30', '2026-12-14']);
    expect(at('2027-01-15')).toEqual(['2027-01-15', '2027-01-28']);
    expect(at('2026-12-30', [])).toEqual(['2026-12-30', '2027-01-14']);
    // Joins only mean something with two paydays.
    expect(periods.periodAt('2026-12-30', [15], [], joined)).toEqual({ start: '2026-12-15', end: '2027-01-14' });
  });

  it('offers to join with the next, to split, or neither', () => {
    const choice = (date: string, list = joined) => {
      const found = periods.joinChoice(date, paydays, [], list);
      expect(found).toEqual(serverPeriods.joinChoice(date, paydays, [], list));
      return found;
    };
    const next = { start: '2026-12-30', end: '2027-01-14' };
    expect(choice('2026-12-20', [])).toEqual({ joined: false, payday: '2026-12-30', next });
    expect(choice('2027-01-05')).toEqual({ joined: true, payday: '2026-12-30', next });
    expect(choice('2026-12-05'), 'the next is already part of a pair').toBeNull();
    expect(choice('2027-01-20')).toMatchObject({ joined: false });
    expect(periods.joinChoice('2026-12-20', [15], [], [])).toBeNull();
  });

  it('expects both salaries until they are in', () => {
    const income = (extra: PlanTransaction[], today = '2026-12-20') => {
      const [, both] = plan(input({ ...december, ...paid(extra), today })).periods;
      return [both.received, both.estimated];
    };
    const first = salary('2026-12-15', 11500);
    expect(plan(input({ ...december, ...paid(), today: '2026-12-10' })).periods[1]).toMatchObject({
      start: '2026-12-15', end: '2027-01-14', estimated: 23000,
    });
    expect(income([first])).toEqual([11500, 11500]);
    expect(income([first], '2027-01-05'), 'its day has passed').toEqual([11500, 0]);
    expect(income([first, salary('2026-12-15', 11500)])).toEqual([23000, 0]);
    expect(income([salary('2026-12-15', 23200)]), 'both in one entry').toEqual([23200, 0]);
  });

  it('goes back to one salary a payday afterwards', () => {
    const together = paid([salary('2026-12-15', 11500), salary('2026-12-15', 12500)]);
    const january = plan(input({ date: '2027-01-20', ...together }));
    expect(january.slot).toBe(2);
    expect(january.periods.map((p) => [p.start, p.income])).toEqual([['2026-12-15', 24000], ['2027-01-15', 11500]]);
    const february = plan(input({ month: '2027-02', date: '2027-02-01', ...together }));
    expect(february.periods.map((p) => p.estimated)).toEqual([12500, 11500]);
    // One entry for both is not taken for a single payday's salary.
    const lump = paid([salary('2026-12-15', 24000)]);
    expect(plan(input({ month: '2027-02', date: '2027-02-01', ...lump })).periods.map((p) => p.estimated)).toEqual([12000, 11000]);
  });

  it('holds what falls due in both halves, each once', () => {
    const data = {
      ...paid(), debtCategory: null,
      debts: [{ id: 7, name: 'Card', current_balance: 9000, minimum_payment: 1000, due_date: 5, is_active: true }],
      bills: [
        bill(1, 'Rent', 5000, '2026-12-20', { repeat_monthly: true, repeat_day: 20 }),
        bill(2, 'Power', 700, '2027-01-08'),
        bill(3, 'Old bill', 300, '2026-12-05'),
      ],
    };
    const due = (extra: Partial<PlanInput>) => {
      const found = plan(input({ ...data, ...extra }));
      const { slot, periods: { length } } = found;
      return found.lines.filter((l) => client.shareFor(l.amount, l.slot, slot, length) > 0).map((l) => [l.name, l.date]);
    };
    const both = [['Rent', '2026-12-20'], ['Card', '2027-01-05'], ['Power', '2027-01-08']];
    expect(due(december)).toEqual(both);
    // From the second half on, what December left unpaid comes out of it too.
    expect(due({ ...december, today: '2027-01-03' })).toEqual([['Old bill', '2026-12-05'], ...both]);
    expect(plan(input({ ...data, ...december, today: '2027-01-03' })).periods[1].bills).toBe(7000);
    expect(due({ date: '2027-01-20' })).toEqual([['Rent', '2027-01-20']]);
  });

  it('keeps what was typed or left out for either half', () => {
    const data = {
      ...paid(), ...december,
      bills: [bill(2, 'Power', 700, '2027-01-08')],
      items: [
        { ...item('Bonus', 500, 2), month: '2026-12' },
        { ...item('Refund', 300, 1), month: '2027-01' },
        { ...item('Room rent', 1000), month: '2027-01' },
        { ...item('Later', 900, 2), month: '2027-01' },
      ],
      excluded: [{ source: 'bill' as const, ref_id: 2, month: '2027-01' }],
    };
    const both = plan(input(data));
    expect(both).toMatchObject({ month: '2026-12', months: ['2026-12', '2027-01'], slot: 2 });
    expect(both.items.map((i) => [i.name, i.amount, i.pay_slot, i.whole])).toEqual([
      ['Bonus', 500, 2, undefined], ['Refund', 300, 2, undefined], ['Room rent', 500, 2, 1000],
    ]);
    expect(both.lines).toMatchObject([{ name: 'Power', excluded: true, month: '2027-01' }]);
    expect(both.periods[1]).toMatchObject({ bills: 0, income: 23000 + 1300 });
  });

  it('can be both halves of one month', () => {
    const data = {
      ...paid(), joined: ['2027-01-15'], date: '2027-01-20',
      items: [item('Refund', 300, 1), item('Bonus', 500, 2), item('Room rent', 1000)],
      bills: [bill(1, 'Rent', 5000, '2027-01-20'), bill(2, 'Power', 700, '2027-01-08')],
      limits: [{ category_id: 2, amount: 3000, date: '2026-12-30' }, { category_id: 2, amount: 4000, date: '2027-01-15' }],
    };
    const month = plan(input(data));
    expect(month).toMatchObject({ month: '2027-01', months: ['2027-01'], slot: 1 });
    expect(month.periods).toMatchObject([{ start: '2026-12-30', end: '2027-01-28', bills: 5700, everyday: 4000, income: 24800 }]);
  });

  it('always has a period to show, whichever are joined', () => {
    for (const days of [[1, 16], [5, 20], [15, 30], [2, 17]]) {
      for (let day = '2026-10-01'; day < '2027-02-01'; day = new Date(Date.parse(day) + 5 * 86_400_000).toISOString().slice(0, 10)) {
        // Every other pair, in both ways they can fall.
        for (const offset of [0, 1]) {
          const list: string[] = [];
          for (let i = periods.periodIndex('2026-08-20', days); list.length < 9; i++) {
            if (i % 2 === offset) list.push(periods.scheduledPayday(i, days));
          }
          const month = client.monthOf(day, days, [], list);
          const found = client.buildPlan(input({ paydays: days, joined: list, month, date: day }));
          const shown = found.periods[found.slot - 1];
          expect(shown.start <= day && day <= shown.end, `${days} ${offset} ${day}`).toBe(true);
          expect({ start: shown.start, end: shown.end }).toEqual(periods.periodAt(day, days, [], list));
        }
      }
    }
  });

  it('fills in limits for both halves', () => {
    const data = input({
      ...paid(), ...december,
      transactions: [tx('2026-11-05', 'expense', 6000, 2)],
    });
    expect(client.usualLimits(data)).toEqual([{ category_id: 2, amount: 6000, date: '2026-12-15' }]);
    expect(server.usualLimits(data)).toEqual(client.usualLimits(data));
    expect(client.usualLimits({ ...data, joined: [] })[0].amount).toBe(3000);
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

  it('joins two pay periods and splits them again', async () => {
    const { mockApi } = await import('../demo/mock-api');
    await mockApi.setPaydays([15, 30]);
    const before = await mockApi.getBudgets();
    expect(before.join).toMatchObject({ joined: false });
    await mockApi.joinPeriods(before.period.start, true);
    const after = await mockApi.getBudgets();
    expect(after).toMatchObject({ period: { start: before.period.start, end: before.join!.next.end }, join: { joined: true } });
    const [plan, { period, monthly_income, outlook }] = await Promise.all([mockApi.getPlan(), mockApi.getDashboard()]);
    expect(plan.periods[plan.slot - 1]).toMatchObject({ start: period.start, end: period.end, received: monthly_income });
    expect(outlook.days_left).toBeGreaterThan(14);
    await mockApi.joinPeriods(after.period.start, false);
    expect((await mockApi.getBudgets()).period).toEqual(before.period);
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
