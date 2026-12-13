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
  const limits = [
    { category_id: 1, amount: 1000, month: 11, year: 2026, rollover: true },
    { category_id: 1, amount: 1000, month: 12, year: 2026, rollover: true },
    { category_id: 2, amount: 500, month: 11, year: 2026, rollover: false },
    { category_id: 3, amount: 200, month: 12, year: 2026, rollover: false },
  ];
  const spent = [
    { category_id: 1, month: 11, year: 2026, total: 400 },
    { category_id: 3, month: 12, year: 2026, total: 250 },
  ];
  const bills = [
    { category_id: 3, amount: 100 },
    { category_id: 1, amount: 1700 },
    { category_id: null, amount: 50.25 },
  ];

  it('gives the same answer in demo mode as on the server', () => {
    for (const [month, year] of [[11, 2026], [12, 2026], [1, 2027], [5, 2027]]) {
      const states = client.categoryStates(limits, spent, month, year);
      expect(states).toEqual(server.categoryStates(limits, spent, month, year));
      expect(client.reservedTotals(states, bills, 300)).toEqual(server.reservedTotals(states, bills, 300));
    }
    for (const [date, day] of [['2027-01-31', 31], ['2026-12-05', 5], ['2028-01-30', 30]] as const) {
      expect(client.nextMonthlyDate(date, day)).toBe(server.nextMonthlyDate(date, day));
    }
  });

  it('carries leftovers only where the category says so', () => {
    const states = client.categoryStates(limits, spent, 12, 2026);
    expect(states.find((s) => s.category_id === 1)).toMatchObject({ carried: 600, remaining: 1600 });
    expect(states.find((s) => s.category_id === 2)).toBeUndefined();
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
    await expect(mockApi.withdrawSavings(goal.id, goal.target_amount * 10)).rejects.toThrow();
  });

  it('carries a ticked limit into the next month and copies limits forward', async () => {
    const [year, month] = todayString().split('-').map(Number);
    const next = month === 12 ? { month: 1, year: year + 1 } : { month: month + 1, year };
    await mockApi.createBudget({ category_id: 1, amount: 100000, month, year, rollover: true });
    const carried = (await mockApi.getBudgets(next.month, next.year)).data!.find((b) => b.category_id === 1);
    expect(carried?.id).toBeNull();
    expect(carried?.carried).toBeGreaterThan(0);
    const { copied } = await mockApi.copyBudgets(next.month, next.year);
    expect(copied).toBeGreaterThan(0);
    expect((await mockApi.copyBudgets(next.month, next.year)).copied).toBe(0);
  });

  it('has no sample entries dated later than today', async () => {
    const { data } = await mockApi.getTransactions({ limit: '200' });
    expect(data!.filter((t) => t.date > todayString())).toEqual([]);
  });
});
