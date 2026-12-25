// Demo mode has to behave like the server: carry-over, money set aside,
// wallets, repeating bills and withdrawals.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as client from '../utils/budget-math.js';
import * as server from '../../../../server/src/services/budget-math';
import { addDays, todayString } from '../utils/date.js';

const store = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
});

let mockApi: typeof import('../demo/mock-api.js').mockApi;

describe('budget maths', () => {
  // Periods numbered in order; here they stand for any four in a row.
  const limits = [
    { category_id: 1, amount: 1000, period: 10, rollover: true },
    { category_id: 1, amount: 1000, period: 11, rollover: true },
    { category_id: 2, amount: 500, period: 10, rollover: false },
    { category_id: 3, amount: 200, period: 11, rollover: false },
  ];
  const spent = [
    { category_id: 1, period: 10, total: 150 },
    { category_id: 1, period: 10, total: 250 },
    { category_id: 3, period: 11, total: 250 },
  ];
  const bills = [
    { category_id: 3, amount: 100 },
    { category_id: 1, amount: 1700 },
    { category_id: null, amount: 50.25 },
  ];

  it('gives the same answer in demo mode as on the server', () => {
    for (const target of [10, 11, 12, 16]) {
      const states = client.categoryStates(limits, spent, target);
      expect(states).toEqual(server.categoryStates(limits, spent, target));
      expect(client.reservedTotals(states, bills, 300)).toEqual(server.reservedTotals(states, bills, 300));
    }
    for (const [date, day] of [['2027-01-31', 31], ['2026-12-05', 5], ['2028-01-30', 30]] as const) {
      expect(client.nextMonthlyDate(date, day)).toBe(server.nextMonthlyDate(date, day));
    }
    for (const paydays of [[], [30], [15, 30]]) {
      for (const date of ['2026-12-13', '2026-12-30', '2027-02-28', '2027-03-01', '2028-02-29']) {
        const paidOn = ['2026-12-29', '2027-02-26'];
        expect(client.periodAt(date, paydays, paidOn)).toEqual(server.periodAt(date, paydays, paidOn));
      }
    }
  });

  it('carries leftovers only where the category says so', () => {
    const states = client.categoryStates(limits, spent, 11);
    expect(states.find((s) => s.category_id === 1)).toMatchObject({ carried: 600, remaining: 1600 });
    expect(states.find((s) => s.category_id === 2)).toBeUndefined();
  });

  it('runs a pay period from one payday to the day before the next', () => {
    expect(client.periodAt('2026-12-13', [15, 30])).toEqual({ start: '2026-11-30', end: '2026-12-14' });
    expect(client.periodAt('2026-12-15', [30, 15])).toEqual({ start: '2026-12-15', end: '2026-12-29' });
    expect(client.periodAt('2027-01-02', [15, 30])).toEqual({ start: '2026-12-30', end: '2027-01-14' });
    // A payday past the end of February falls on its last day.
    expect(client.periodAt('2027-02-28', [15, 30])).toEqual({ start: '2027-02-26', end: '2027-03-14' });
    expect(client.periodAt('2026-12-13', [])).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    const at = client.periodIndex('2026-12-13', [15, 30]);
    expect(client.periodStart(at + 1, [15, 30])).toBe('2026-12-15');
    // 15 November 2026 is a Sunday.
    expect(client.periodStart(at - 1, [15, 30])).toBe('2026-11-13');
  });

  it('starts a period early when the salary came early', () => {
    // 30 December is a holiday, so pay recorded on the 29th opens the period.
    expect(client.periodAt('2026-12-29', [15, 30], ['2026-12-29'])).toEqual({ start: '2026-12-29', end: '2027-01-14' });
    expect(client.periodAt('2026-12-29', [15, 30]).start).toBe('2026-12-15');
    expect(client.periodAt('2026-12-28', [15, 30], ['2026-12-29']).end).toBe('2026-12-28');
    // Six days ahead is too early to be this payday's salary.
    expect(client.periodAt('2026-12-29', [15, 30], ['2026-12-24']).start).toBe('2026-12-15');
    // 30 January 2027 is a Saturday: expected Friday, but the record decides.
    expect(client.periodAt('2027-01-29', [15, 30]).start).toBe('2027-01-29');
    expect(client.periodAt('2027-01-29', [15, 30], ['2027-01-30']).start).toBe('2027-01-15');
    // A payday on the 1st can arrive in the month before.
    expect(client.periodAt('2026-12-31', [1], ['2026-12-31']).start).toBe('2026-12-31');
    // Calendar months never move.
    expect(client.periodAt('2026-12-31', [], ['2026-12-31']).start).toBe('2026-12-01');
  });

  it('moves a debt to next month once this month is paid', () => {
    expect(client.debtDueDate(31, false, '2027-02-10')).toBe('2027-02-28');
    expect(client.debtDueDate(5, true, '2026-12-13')).toBe('2027-01-05');
  });
});

describe('demo money planning', () => {
  // Fresh sample data each time: the store keeps it in a module-level cache.
  beforeEach(async () => {
    store.clear();
    vi.resetModules();
    ({ mockApi } = await import('../demo/mock-api.js'));
  });

  const balance = async () => (await mockApi.getDashboard()).total_balance;

  it('keeps set-aside money in the balance but not in free to spend', async () => {
    const before = await mockApi.getDashboard();
    await mockApi.createReserve({ name: 'Trip', amount: 1000 });
    const after = await mockApi.getDashboard();
    expect(after.total_balance).toBe(before.total_balance);
    expect(after.free_to_spend).toBeCloseTo(before.free_to_spend - 1000);
  });

  it('holds a bill back only once it is due', async () => {
    const free = async () => (await mockApi.getDashboard()).free_to_spend;
    const before = await free();
    const bill = (name: string, due_date: string | null) =>
      mockApi.createBill({ item_type: 'bill', name, amount: 700, due_date });
    await bill('Later', addDays(todayString(), 1));
    await bill('Someday', null);
    expect(await free()).toBeCloseTo(before);
    await bill('Today', todayString());
    expect(await free()).toBeCloseTo(before - 700);
    await bill('Late', addDays(todayString(), -3));
    expect(await free()).toBeCloseTo(before - 1400);
  });

  it('spends set-aside money without using a limit, and gives it back on delete', async () => {
    const reserve = await mockApi.createReserve({ name: 'Trip', amount: 1000 });
    const limitsBefore = (await mockApi.getDashboard()).reserved.budgets;
    const { transaction } = await mockApi.spendReserve(reserve.id, 400, { category_id: 1 });
    expect((await mockApi.getDashboard()).reserved.budgets).toBe(limitsBefore);
    await expect(mockApi.spendReserve(reserve.id, 700)).rejects.toThrow();
    await mockApi.deleteTransaction(transaction.id);
    const { data } = await mockApi.getReserves();
    expect(data.find((r) => r.id === reserve.id)?.amount).toBe(1000);
  });

  it('keeps wallet balances in step without moving the total', async () => {
    const before = await mockApi.getWallets();
    const [cash, bank] = before.data;
    await mockApi.createTransfer({ from_wallet_id: cash.id, to_wallet_id: bank.id, amount: 500 });
    await mockApi.createTransaction({ type: 'expense', amount: 200, category_id: 1, wallet_id: bank.id });
    const after = await mockApi.getWallets();
    expect(after.data.find((w) => w.id === bank.id)?.balance).toBeCloseTo(bank.balance + 300);
    expect(after.total).toBeCloseTo(before.total - 200);
    expect(after.total).toBeCloseTo(await balance());
    await mockApi.deleteWallet(bank.id);
    expect((await mockApi.getWallets()).total).toBeCloseTo(after.total);
  });

  it('makes next month’s copy of a repeating bill, and removes it on reopen', async () => {
    const bill = await mockApi.createBill({
      item_type: 'bill', name: 'Rent', amount: 800, due_date: todayString(), repeat_monthly: true,
    });
    const { item } = await mockApi.payOrBuyItem(bill.id, true, { amount: 850 });
    expect(item.amount).toBe(850);
    const copies = () => mockApi.getBills().then((r) => r.data.filter((b) => b.name === 'Rent' && b.status === 'pending'));
    expect(await copies()).toMatchObject([{ amount: 800 }]);
    await mockApi.updateBill(bill.id, { status: 'pending', remove_payment: true });
    expect(await copies()).toMatchObject([{ id: bill.id }]);
  });

  it('stops a bill after its last payment', async () => {
    const bill = await mockApi.createBill({
      item_type: 'bill', name: 'Phone plan', amount: 500, due_date: todayString(), repeat_monthly: true, repeat_left: 2,
    });
    const pending = () => mockApi.getBills().then((r) => r.data.filter((b) => b.name === 'Phone plan' && b.status === 'pending'));
    await mockApi.payOrBuyItem(bill.id);
    const [last] = await pending();
    expect(last.repeat_left).toBe(1);
    await mockApi.payOrBuyItem(last.id);
    expect(await pending()).toEqual([]);
  });

  it('counts every payment left in the bills to pay', async () => {
    const total = async () => [
      (await mockApi.getBills()).total_pending_bills,
      (await mockApi.getDashboard()).pending_bills_total,
    ];
    const [page, overview] = await total();
    await mockApi.createBill({ item_type: 'bill', name: 'Loan', amount: 957, repeat_monthly: true, repeat_left: 3 });
    expect(await total()).toEqual([page + 2871, overview + 2871]);
  });

  it('brings money back out of a savings goal', async () => {
    const goal = (await mockApi.getSavings()).data![0];
    const before = await balance();
    const after = await mockApi.withdrawSavings(goal.id, 100);
    expect(after.current_amount).toBe(goal.current_amount - 100);
    expect(await balance()).toBeCloseTo(before + 100);
    const plan = await mockApi.getPlan();
    expect(plan.periods[plan.slot - 1].received, 'not income in the plan').toBe((await mockApi.getDashboard()).monthly_income);
    await expect(mockApi.withdrawSavings(goal.id, goal.target_amount * 10)).rejects.toThrow();
  });

  it('carries a ticked limit into the next month and copies limits forward', async () => {
    const next = addDays((await mockApi.getBudgets()).period.end, 1);
    await mockApi.createBudget({ category_id: 1, amount: 100000, rollover: true });
    const carried = (await mockApi.getBudgets(next)).data!.find((b) => b.category_id === 1);
    expect(carried?.id).toBeNull();
    expect(carried?.carried).toBeGreaterThan(0);
    const { copied } = await mockApi.copyBudgets(next);
    expect(copied).toBeGreaterThan(0);
    expect((await mockApi.copyBudgets(next)).copied).toBe(0);
  });

  it('takes money lent out of the balance until it is paid back, never as spending or income', async () => {
    const before = await mockApi.getDashboard();
    const loan = async (id: number) => (await mockApi.getLoans()).data.find((l) => l.id === id);
    const entry = await mockApi.createTransaction(
      { type: 'lent', amount: 1000, category_id: 1, new_loan: { name: 'Ben', due_date: '2020-01-05' } });
    const id = entry.loan_id!;
    expect(entry).toMatchObject({ category_id: null, description: 'Lent to Ben' });
    const lent = await mockApi.getDashboard();
    expect(lent).toMatchObject({ total_balance: before.total_balance - 1000, monthly_lent: 1000,
      monthly_income: before.monthly_income, monthly_expenses: before.monthly_expenses });
    expect(lent.owed_to_you.total).toBe(before.owed_to_you.total + 1000);
    expect(lent.owed_to_you.late).toEqual([{ name: 'Ben', amount: 1000, due_date: '2020-01-05' }]);
    expect((await mockApi.getWallets()).total).toBe(lent.total_balance);

    const back = await mockApi.createTransaction({ type: 'repaid', amount: 400, category_id: null, loan_id: id });
    expect(await loan(id)).toMatchObject({ lent: 1000, repaid: 400, owed: 600 });
    expect((await mockApi.getDashboard()).monthly_income).toBe(before.monthly_income);
    await expect(mockApi.createTransaction({ type: 'repaid', amount: 601, category_id: null, loan_id: id })).rejects.toThrow('only owes you ₱600.00');
    await expect(mockApi.updateTransaction(back.id, { amount: 1001 })).rejects.toThrow('only owes you');
    await mockApi.updateTransaction(back.id, { amount: 1000 });
    expect((await loan(id))!.owed).toBe(0);

    // The same person again, whatever the case; the old date no longer holds.
    const again = await mockApi.createTransaction({ type: 'lent', amount: 200, category_id: null, new_loan: { name: 'BEN' } });
    expect(again.loan_id).toBe(id);
    expect(await loan(id)).toMatchObject({ name: 'Ben', owed: 200, due_date: null });
    await mockApi.updateLoan(id, { forgiven: true });
    expect((await loan(id))!.owed).toBe(0);
    for (const t of [entry, back, again]) await mockApi.deleteTransaction(t.id);
    expect(await loan(id), 'nothing was lent any more').toBeUndefined();
    expect((await mockApi.getDashboard()).total_balance).toBe(before.total_balance);
  });

  it('turns an expense into money lent, and lists money lent before the records', async () => {
    const before = await mockApi.getDashboard();
    const spent = await mockApi.createTransaction({ type: 'expense', amount: 300, category_id: 1, description: 'For Cara' });
    await expect(mockApi.updateTransaction(spent.id, { type: 'lent' })).rejects.toThrow('Say who you lent it to');
    const lent = await mockApi.updateTransaction(spent.id, { type: 'lent', new_loan: { name: 'Cara' } });
    expect(lent).toMatchObject({ type: 'lent', category_id: null, description: 'For Cara' });
    const loan = await mockApi.addUntrackedLoan({ name: 'Cara', amount: 50 });
    expect(loan).toMatchObject({ id: lent.loan_id, untracked: 50, owed: 350 });
    const after = await mockApi.getDashboard();
    expect(after.total_balance, 'money lent before the records was never in it').toBe(before.total_balance - 300);
    expect(after.monthly_expenses).toBe(before.monthly_expenses);
    await mockApi.deleteLoan(loan.id);
    expect((await mockApi.getDashboard()).total_balance).toBe(after.total_balance);
    await mockApi.deleteTransaction(spent.id);
  });

  it('counts a goal as money to spend from its day on, wherever the money is', async () => {
    const before = await mockApi.getDashboard();
    const goal = await mockApi.createSavingsGoal({ name: 'Later', target_amount: 900, spend_from: todayString() });
    await mockApi.contributeSavings(goal.id, 900);
    const kept = await mockApi.getDashboard();
    expect(kept.total_balance).toBe(before.total_balance - 900);
    expect(kept.outlook.left).toBe(before.outlook.left);
    expect(kept.free_to_spend).toBe(kept.outlook.balance_today + 900 - kept.reserved.total);
    await mockApi.withdrawSavings(goal.id, 400);
    expect((await mockApi.getDashboard()).outlook.left).toBe(before.outlook.left);
    await mockApi.updateSavingsGoal(goal.id, { spend_from: null });
    const saved = await mockApi.getDashboard();
    expect(saved.outlook).toMatchObject({ left: before.outlook.left - 500, kept: [] });
    await mockApi.withdrawSavings(goal.id, 500);
    await mockApi.deleteSavingsGoal(goal.id);
  });

  it('adds borrowed money to the balance and a debt, never to income', async () => {
    const before = await mockApi.getDashboard();
    const walletsBefore = await mockApi.getWallets();
    const debts = async () => (await mockApi.getDebts()).data;
    const known = (await debts()).length;
    const loan = await mockApi.createTransaction(
      { type: 'borrowed', amount: 2500, category_id: 1, description: 'GLoan', new_debt: true });
    expect(loan.category_id).toBeNull();
    const after = await mockApi.getDashboard();
    expect(after.total_balance).toBe(before.total_balance + 2500);
    expect((await mockApi.getWallets()).total).toBe(walletsBefore.total + 2500);
    expect(after).toMatchObject({ monthly_income: before.monthly_income, monthly_expenses: before.monthly_expenses,
      monthly_borrowed: 2500, budget_income: before.budget_income });
    expect(after.overall.net_worth).toBeLessThanOrEqual(before.overall.net_worth);
    const listed = (await debts()).find((d) => d.id === loan.debt_id);
    expect(listed).toMatchObject({ name: 'GLoan', total_amount: 2500, current_balance: 2500 });

    const more = await mockApi.createTransaction(
      { type: 'borrowed', amount: 500, category_id: null, description: 'More', debt_id: loan.debt_id! });
    await mockApi.payDebt(loan.debt_id!, 1000);
    expect((await debts()).find((d) => d.id === loan.debt_id)).toMatchObject({ total_amount: 3000, current_balance: 2000 });
    await mockApi.deleteTransaction(more.id);
    expect((await debts()).find((d) => d.id === loan.debt_id)).toMatchObject({ total_amount: 2500, current_balance: 1500 });
    // With nothing borrowed any more there is no debt to list.
    await mockApi.updateTransaction(loan.id, { type: 'income', category_id: 1 });
    expect((await debts()).length).toBe(known);
  });

  it('counts income and spending by pay period once paydays are set', async () => {
    await mockApi.setPaydays([15, 30]);
    const before = await mockApi.getDashboard();
    const { start } = before.period;
    await mockApi.createTransaction({ type: 'income', amount: 2500, category_id: 1, date: start });
    await mockApi.createTransaction({ type: 'income', amount: 9999, category_id: 1, date: addDays(start, -1) });
    const after = await mockApi.getDashboard();
    expect(after.monthly_income).toBe(before.monthly_income + 2500);
    expect(after.budget_income).toBe(after.monthly_income);
    expect((await mockApi.getBudgets()).period).toMatchObject({ start, paydays: [15, 30] });
  });

  it('has no sample entries dated later than today', async () => {
    const { data } = await mockApi.getTransactions({ limit: '200' });
    expect(data!.filter((t) => t.date > todayString())).toEqual([]);
  });
});
