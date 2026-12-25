// What is ahead, on the Overview. Demo mode carries its own copy of the
// calculation, so every case runs it and the server's on the same input.
import { describe, expect, it } from 'vitest';
import { buildOutlook, type OutlookInput } from '../utils/outlook.js';
import { buildPlan, monthOf, type PlanBill, type PlanDebt, type PlanInput } from '../utils/planner.js';
import { periodIndex, periodNumber } from '../utils/budget-math.js';
import { buildOutlook as onServer } from '../../../../server/src/services/outlook';

const bill = (id: number, name: string, amount: number, due_date: string | null, extra: Partial<PlanBill> = {}): PlanBill => ({
  id, item_type: 'bill', name, amount, due_date, category_id: null, status: 'pending',
  repeat_monthly: false, repeat_day: null, repeat_left: null, paid_transaction_id: null, ...extra,
});
const debt = (id: number, name: string, current_balance: number, minimum_payment: number, due_date: number | null): PlanDebt =>
  ({ id, name, current_balance, minimum_payment, due_date, is_active: true });
const tx = (date: string, amount: number, extra: Partial<PlanInput['transactions'][number]> = {}) =>
  ({ id: 1, type: 'expense' as const, amount, category_id: null, date, debt_id: null, is_salary: false, ...extra });
const salary = (date: string, amount: number) => tx(date, amount, { type: 'income', is_salary: true });

/** Paid on the 15th and 30th; 25 December falls in the second period of the month. */
function outlook(plan: Partial<PlanInput> = {}, money: Partial<OutlookInput> = {}) {
  const base: PlanInput = {
    month: '', date: '', today: '2026-12-25', paydays: [15, 30], paidOn: [], items: [], bills: [], debts: [],
    debtCategory: null, excluded: [], limits: [],
    transactions: [salary('2026-11-30', 16000), salary('2026-12-15', 15000)], ...plan,
  };
  const nextPayday = !base.paydays.length ? '2027-01-01'
    : periodNumber(periodIndex(base.today, base.paydays, [], base.joined), base.paydays, [], base.joined).end > '2027-01' ? '2027-01-15' : '2026-12-30';
  const at = (date: string) => buildPlan({ ...base, date, month: monthOf(date, base.paydays, [], base.joined) });
  const given: OutlookInput = {
    today: base.today, next_payday: nextPayday, balance: 5000, setAside: 500, kept: [], entries: [],
    now: at(base.today), next: at(nextPayday),
    debts: base.debts.map((d) => ({
      id: d.id, name: d.name, balance: d.current_balance, annualRate: 12, minPayment: d.minimum_payment,
    })),
    ...money,
  };
  const result = buildOutlook(given);
  expect(result).toEqual(onServer(given));
  return result;
}

describe('until the next payday', () => {
  it('takes out bills due before it, and leaves later ones to the next pay', () => {
    const result = outlook({ bills: [
      bill(1, 'Power', 1500, '2026-12-28'),
      bill(2, 'Rent', 9000, '2027-01-05'),
      bill(3, 'Someday', 400, null),
    ] });
    expect(result.due).toMatchObject({ total: 1500, items: [{ name: 'Power', overdue: false }] });
    expect(result).toMatchObject({ days_left: 5, left: 3000, per_day: 600 });
    expect(result.next).toEqual({ income: 16000, due: 9000, recorded: 0, kept: 0, left: 7000 });
  });

  it('still counts what went unpaid in the earlier pay period of the month', () => {
    const result = outlook({ bills: [bill(1, 'Water', 700, '2026-12-10')], debts: [debt(4, 'Card', 9000, 1000, 5)] });
    expect(result.due.items.map((i) => [i.name, i.amount, i.overdue])).toEqual([['Card', 1000, true], ['Water', 700, true]]);
  });

  it('runs to the end of two joined pay periods, counting each payment once', () => {
    const plan = {
      joined: ['2026-12-30'],
      bills: [
        bill(1, 'Water', 700, '2026-12-10'), bill(2, 'Power', 1500, '2026-12-28'),
        bill(3, 'Rent', 9000, '2027-01-05'), bill(4, 'Phone', 600, '2027-01-20'),
      ],
      debts: [debt(4, 'Card', 9000, 1000, 5)],
    };
    const now = outlook(plan, { balance: 20000 });
    // Water and December's card payment are overdue; January's falls inside too.
    expect(now.due.items.map((i) => [i.name, i.date])).toEqual([
      ['Card', '2026-12-05'], ['Water', '2026-12-10'], ['Power', '2026-12-28'], ['Card', '2027-01-05'], ['Rent', '2027-01-05'],
    ]);
    expect(now).toMatchObject({ days_left: 21, due: { total: 13200 }, left: 6300, per_day: 300 });
    // Only what is due from 15 January is left to the next pay.
    expect(now.next).toMatchObject({ due: 600 });
    // The same once January has begun.
    const later = outlook({ ...plan, today: '2027-01-03' }, { balance: 20000 });
    expect(later.due.total).toBe(13200);
    expect(later.next.due).toBe(600);
  });

  it('says how short the balance is, with nothing a day', () => {
    expect(outlook({ bills: [bill(1, 'Rent', 9000, '2026-12-27')] })).toMatchObject({ left: -4500, per_day: 0 });
  });

  it('leaves out paid bills and lines taken out of the plan', () => {
    const result = outlook({
      bills: [bill(1, 'Paid', 800, '2026-12-20', { status: 'completed' }), bill(2, 'Skipped', 900, '2026-12-28')],
      excluded: [{ source: 'bill', ref_id: 2 }],
    });
    expect(result.due).toEqual({ total: 0, items: [] });
  });

  it('counts only the unpaid part of a debt minimum', () => {
    const debts = [debt(4, 'Card', 9000, 1000, 28)];
    const part = [salary('2026-12-15', 15000), tx('2026-12-16', 400, { debt_id: 4 })];
    expect(outlook({ debts, transactions: part }).due.total).toBe(600);
    const whole = [salary('2026-12-15', 15000), tx('2026-12-16', 1000, { debt_id: 4 })];
    expect(outlook({ debts, transactions: whole }).due.total).toBe(0);
  });

  it('spreads a debt with no due day over the month, once', () => {
    const debts = [debt(4, 'Family', 9000, 1000, null)];
    // In the first half: half now, half from the next pay.
    const early = outlook({ debts, today: '2026-12-03' }, { next_payday: '2026-12-15' });
    expect(early.due.total).toBe(500);
    // In the second half the whole minimum is still owed.
    expect(outlook({ debts }).due.total).toBe(1000);
  });

  it('does not charge the next pay for more than a debt has left', () => {
    const result = outlook({ debts: [debt(4, 'Card', 800, 1000, 30)] });
    expect(result.due.total + result.next.due).toBe(800);
    expect(outlook({ debts: [debt(4, 'Card', 1300, 1000, null)] }).next.due).toBe(300);
  });

  it('keeps pay and payments entered ahead with the pay they belong to', () => {
    const planned = [
      salary('2026-12-15', 15000), salary('2026-12-30', 12000),
      tx('2026-12-30', 9000), tx('2026-12-28', 200),
    ];
    const entries = planned.map((t) => ({ date: t.date, type: t.type, amount: t.amount, budget_group: null }));
    // 3,000 in hand today; the rest of the 5,800 is dated later.
    const result = outlook({ transactions: planned }, { balance: 5800, setAside: 0, entries });
    expect(result).toMatchObject({ balance_today: 3000, left: 2800, dated_ahead: { amount: 12000, date: '2026-12-30' } });
    expect(result.next).toEqual({ income: 12000, due: 0, recorded: 9000, kept: 0, left: 3000 });
  });

  it('takes out money lent and puts back what was repaid, by the day it moved', () => {
    const entry = (date: string, type: 'lent' | 'repaid', amount: number) => ({ date, type, amount, budget_group: null });
    const result = outlook({}, { balance: 5000, entries: [
      entry('2026-12-20', 'lent', 100), entry('2026-12-28', 'lent', 700), entry('2026-12-31', 'lent', 300), entry('2027-01-02', 'repaid', 200),
    ] });
    expect(result.balance_today).toBe(5800);
    expect(result.left).toBe(5000 + 300 - 200 - 500);
    expect(result.next.recorded).toBe(300);
    expect(result.dated_ahead).toBeNull();
  });

  describe('with spending money kept in savings', () => {
    const joined = { joined: ['2026-12-30'] };
    const kept = [{ name: 'January', amount: 4500, from: '2027-01-01' }];
    const parts = (result: ReturnType<typeof outlook>) => result.stages.map((s) => [s.from, s.to, s.days, s.left, s.per_day]);

    it('is one stage without any', () => {
      const result = outlook();
      expect(parts(result)).toEqual([['2026-12-25', '2026-12-29', 5, 4500, 900]]);
      expect(result).toMatchObject({ left: 4500, per_day: 900, kept: [] });
    });

    it('gives the days before and after it starts their own figure', () => {
      const result = outlook(joined, { balance: 1400, setAside: 0, kept });
      expect(parts(result)).toEqual([
        ['2026-12-25', '2026-12-31', 7, 1400, 200], ['2027-01-01', '2027-01-14', 14, 4500, 321.42],
      ]);
      expect(result).toMatchObject({ balance_today: 1400, left: 5900, per_day: 200, days_left: 21, kept });
    });

    it('pays each bill from the stage it falls in, and entries dated ahead count there', () => {
      const bills = [bill(1, 'Power', 300, '2026-12-28'), bill(2, 'Rent', 1500, '2027-01-05')];
      const entries = [{ date: '2027-01-02', type: 'income' as const, amount: 700, budget_group: null }];
      const result = outlook({ ...joined, bills }, { balance: 2100, setAside: 0, kept, entries });
      expect(result.stages.map((s) => s.left)).toEqual([1100, 3700]);
      expect(result.left).toBe(4800);
    });

    it('keeps money back now for what the later days cannot pay', () => {
      const bills = [bill(1, 'Rent', 5000, '2027-01-05')];
      const result = outlook({ ...joined, bills }, { balance: 1400, setAside: 0, kept });
      expect(result.stages.map((s) => s.left)).toEqual([900, 0]);
    });

    it('is short now even when the later money would cover it', () => {
      const result = outlook({ ...joined, bills: [bill(1, 'Power', 2000, '2026-12-28')] }, { balance: 1400, setAside: 0, kept });
      expect(result.stages.map((s) => s.left)).toEqual([-600, 4500]);
      expect(result).toMatchObject({ left: 3900, per_day: 0 });
    });

    it('counts it at once when its day has come', () => {
      const started = [{ ...kept[0], from: '2026-12-25' }];
      const result = outlook(joined, { balance: 600, setAside: 0, kept: started });
      expect(parts(result)).toEqual([['2026-12-25', '2027-01-14', 21, 5100, 242.85]]);
    });

    it('goes to the next pay when it is for then', () => {
      const result = outlook({}, { kept: [{ ...kept[0], from: '2026-12-30' }] });
      expect(result).toMatchObject({ left: 4500, kept: [], next: { kept: 4500, left: 20500 } });
      expect(result.stages).toHaveLength(1);
      expect(outlook({}, { kept: [{ ...kept[0], from: '2027-06-01' }] }).next).toMatchObject({ kept: 0, left: 16000 });
    });
  });

  it('has borrowed money to use, but not as the next pay', () => {
    const entries = [
      { date: '2026-12-20', type: 'borrowed' as const, amount: 2500, budget_group: null },
      { date: '2027-01-02', type: 'borrowed' as const, amount: 1000, budget_group: null },
    ];
    // Both are in the balance of 6,000; only the first is in hand.
    expect(outlook({}, { balance: 6000, entries })).toMatchObject({
      balance_today: 5000, left: 4500, dated_ahead: null, next: { income: 16000, recorded: 0 },
    });
  });

  it('mentions pay that has not come in, without counting it', () => {
    const result = outlook({ paydays: [], transactions: [salary('2026-11-28', 30000)] });
    expect(result).toMatchObject({ still_expected: 30000, left: 4500, days_left: 7 });
  });
});

describe('what the debts cost', () => {
  it('gives the monthly interest and when the minimums clear them', () => {
    const { debt: cost } = outlook({ debts: [debt(4, 'Card', 10000, 1000, 28), debt(5, 'Loan', 2000, 500, 28)] });
    expect(cost).toMatchObject({ interest_a_month: 120, months_left: 9, costliest: { name: 'Card', rate: 12 } });
  });

  it('has no end date when the minimums never clear them', () => {
    expect(outlook({ debts: [debt(4, 'Card', 100000, 100, 28)] }).debt.months_left).toBeNull();
    expect(outlook().debt).toEqual({ interest_a_month: 0, months_left: 0, costliest: null });
  });
});
