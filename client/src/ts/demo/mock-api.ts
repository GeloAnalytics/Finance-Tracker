// OneHarbor — Demo Mode mock API
//
// Implements the exact same surface as `api` in ../api.ts, but reads/writes
// the in-browser demo store instead of making network requests. Mirrors the
// server controllers' logic (server/src/controllers/*.ts) closely enough
// that every view behaves identically to the real app.

import { getDemoData, saveDemoData } from './mock-store.js';
import { moneyMockApi, demoReserves, demoWallets, openingTotal } from './mock-money.js';
import {
  categoryStates, joinChoice, nextMonthlyDate, periodAt, periodIndex, periodNumber, periodStart, reservedTotals, scheduledPayday,
  type CategoryState,
} from '../utils/budget-math.js';
import { findBestResponse } from './financial-literacy.js';
import { moduleMockApi } from '../modules/registry-api.js';
import { planInput, type PlannerDemo } from '../modules/planner/mock.js';
import { lendingSummary, loanForEntry, tidyLoan } from '../modules/lending/mock.js';
import { todayString, addDays } from '../utils/date.js';
import { calculatePayoff } from '../utils/payoff.js';
import { buildInsights } from '../utils/insights.js';
import { buildOutlook } from '../utils/outlook.js';
import { buildPlan } from '../utils/planner.js';
import type { DemoTransaction, DemoDebt, DemoSavingsGoal } from './mock-data.js';
import type {
  Category,
  CategoryDTO,
  PaymentDetails,
  Reserve,
  DashboardData,
  PaginatedTransactions,
  EntryType,
  Transaction,
  CreateTransactionDTO,
  UpdateTransactionDTO,
  BudgetsResponse,
  BudgetSuggestion,
  CreateBudgetDTO,
  DebtsResponse,
  Debt,
  CreateDebtDTO,
  UpdateDebtDTO,
  PayoffPlan,
  SavingsResponse,
  SavingsGoal,
  CreateSavingsGoalDTO,
  UpdateSavingsGoalDTO,
  ChatMessage,
  BudgetAllocation,
  BillsResponse,
  BillItem,
  CreateBillDTO,
  UpdateBillDTO,
} from '../types.js';

const CHART_COLORS = ['#7c5cfc', '#34d399', '#f59e0b', '#ef4444', '#3b82f6', '#ec4899', '#8b5cf6', '#14b8a6', '#f97316', '#6366f1', '#a855f7', '#06b6d4'];
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

// A small artificial delay so the UI feels like it's hitting a real network — not required, purely cosmetic.
const delay = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

function categoryById(id: number | null) {
  if (id === null) return undefined;
  return getDemoData().categories.find((c) => c.id === id);
}

function toTransaction(t: DemoTransaction): Transaction {
  const cat = categoryById(t.category_id);
  return {
    id: t.id,
    type: t.type,
    amount: t.amount,
    category_id: t.category_id,
    category_name: cat?.name,
    category_icon: cat?.icon,
    description: t.description,
    date: t.date,
    debt_id: t.debt_id ?? null,
    savings_goal_id: t.savings_goal_id ?? null,
    reserve_id: t.reserve_id ?? null,
    loan_id: t.loan_id ?? null,
    from_bill: !!billPaidBy(t.id),
    wallet_id: t.wallet_id ?? null,
    wallet_name: demoWallets().find((w) => w.id === t.wallet_id)?.name ?? null,
  };
}

function billPaidBy(transactionId: number): BillItem | undefined {
  return ((getDemoData() as any).bills as BillItem[] | undefined)?.find((b) => b.paid_transaction_id === transactionId);
}

/** How much a transaction counts towards what it is linked to (negative: taken out). */
function paymentEffect(tx: DemoTransaction): number {
  if (tx.savings_goal_id) return tx.type === 'expense' ? tx.amount : -tx.amount;
  return tx.type === 'expense' ? tx.amount : tx.type === 'borrowed' ? -tx.amount : 0;
}

/** A linked payment's effect changed by `delta`; applies that change. */
function applyPaymentChange(tx: DemoTransaction, delta: number): void {
  if (!delta) return;
  const store = getDemoData();
  const debt = store.debts.find((d) => d.id === tx.debt_id);
  if (debt && tx.type === 'borrowed') {
    // More or less was borrowed, so what the debt started at moves as well.
    const balance = Math.max(debt.current_balance - delta, 0);
    if (debt.total_amount - delta <= 0 && balance === 0) {
      store.debts = store.debts.filter((d) => d.id !== debt.id);
      for (const t of store.transactions) if (t.debt_id === debt.id) t.debt_id = null;
    } else {
      debt.total_amount = Math.max(debt.total_amount - delta, balance, 0.01);
      debt.current_balance = balance;
      debt.is_active = balance > 0;
    }
  } else if (debt) {
    debt.current_balance = Math.max(debt.current_balance - delta, 0);
    debt.total_amount = Math.max(debt.total_amount, debt.current_balance);
    debt.is_active = debt.current_balance > 0;
  }
  const goal = store.savingsGoals.find((g) => g.id === tx.savings_goal_id);
  if (goal) {
    goal.current_amount = Math.max(goal.current_amount + delta, 0);
    goal.is_completed = goal.current_amount >= goal.target_amount;
  }
  const reserve = demoReserves().find((r) => r.id === tx.reserve_id);
  if (reserve) reserve.amount = Math.max(reserve.amount - delta, 0);
}

/** Removes the next month's copy a payment created, when it is still unpaid. */
function removeNextBill(bill: BillItem): void {
  const store = getDemoData() as any;
  store.bills = (store.bills ?? []).filter((b: BillItem) => !(b.id === bill.next_bill_id && b.status === 'pending'));
  bill.next_bill_id = null;
}

function reopenPaidBill(transactionId: number): void {
  const bill = billPaidBy(transactionId);
  if (!bill) return;
  removeNextBill(bill);
  bill.status = 'pending';
  bill.paid_transaction_id = null;
}

/** Records a payment made from another page as an expense. */
function addExpense(amount: number, categoryId: number, description: string, date: string, link: Partial<DemoTransaction>): DemoTransaction {
  const store = getDemoData();
  const tx: DemoTransaction = {
    id: store.nextIds.transaction++, type: 'expense', amount, category_id: categoryId,
    description, date, created_at: new Date().toISOString(), ...link,
  };
  store.transactions.push(tx);
  return tx;
}

const nextCategoryId = () => Math.max(0, ...getDemoData().categories.map((c) => c.id)) + 1;

function categoryForGroup(group: 'savings' | 'debt_payments', name: string, icon: string): number {
  const { categories } = getDemoData();
  const found = categories.find((c) => c.budget_group === group && c.name === name)
    ?? categories.find((c) => c.budget_group === group);
  if (found) return found.id;
  const id = nextCategoryId();
  categories.push({ id, name, icon, type: 'expense', budget_group: group });
  return id;
}

function toDebt(d: DemoDebt): Debt {
  return { ...d };
}

function toSavingsGoal(g: DemoSavingsGoal): SavingsGoal {
  return { ...g, spend_from: g.spend_from ?? null };
}

const demoPaydays = (): number[] => getDemoData().paydays ?? [];
const demoJoined = (): string[] => getDemoData().joinedPaydays ?? [];

/** Days salary was recorded, which is when an early pay period starts. */
const demoPaidOn = (): string[] => getDemoData().transactions
  .filter((t) => t.type === 'income' && categoryById(t.category_id)?.name.toLowerCase() === 'salary')
  .map((t) => t.date);

function withCategory(item: BillItem): BillItem {
  const cat = categoryById(item.category_id);
  return { ...item, category_name: cat?.name, category_icon: cat?.icon };
}

// ── Dashboard ────────────────────────────────────────────────────────────────

async function getDashboard(): Promise<DashboardData> {
  await delay();
  const data = getDemoData();
  const now = new Date();
  const paydays = demoPaydays();
  const paidOn = demoPaidOn();

  let totalIncome = 0, totalExpenses = 0, totalSaved = 0;
  const opening = openingTotal();
  let totalBorrowed = 0, monthlyBorrowed = 0;
  let owedBack = 0, monthlyLent = 0, monthlyRepaid = 0;
  let monthlyIncome = 0, monthlyExpenses = 0, monthlySaved = 0, budgetIncome = 0;
  const trendMap: Record<string, { income: number; expenses: number; saved: number }> = {};
  const today = todayString(now);
  const index = periodIndex(today, paydays, paidOn, demoJoined());
  const period = periodNumber(index, paydays, paidOn, demoJoined());
  const trendStart = periodStart(index - 5, paydays, paidOn, demoJoined());

  for (const t of data.transactions) {
    // In the balance, but never income.
    if (t.type === 'borrowed') {
      totalBorrowed += t.amount;
      if (t.date >= period.start && t.date <= period.end) monthlyBorrowed += t.amount;
      continue;
    }
    // Lent out or paid back: neither spending nor income.
    if (t.type === 'lent' || t.type === 'repaid') {
      owedBack += t.type === 'lent' ? t.amount : -t.amount;
      if (t.date >= period.start && t.date <= period.end) {
        if (t.type === 'lent') monthlyLent += t.amount;
        else monthlyRepaid += t.amount;
      }
      continue;
    }
    // Money filed under a savings category is set aside, not spent; income
    // filed there is that money coming back out.
    const inSavings = categoryById(t.category_id)?.budget_group === 'savings';
    const kind = inSavings ? 'saved' : t.type === 'income' ? 'income' : 'expenses';
    const amount = inSavings && t.type === 'income' ? -t.amount : t.amount;
    if (kind === 'income') totalIncome += amount;
    else if (kind === 'saved') totalSaved += amount;
    else totalExpenses += amount;

    if (kind === 'income' && t.date >= addDays(today, -30) && t.date <= today) budgetIncome += t.amount;
    if (t.date >= period.start && t.date <= period.end) {
      if (kind === 'income') monthlyIncome += t.amount;
      else if (kind === 'saved') monthlySaved += amount;
      else monthlyExpenses += t.amount;
    }

    if (t.date >= trendStart) {
      const key = periodAt(t.date, paydays, paidOn, demoJoined()).start;
      if (!trendMap[key]) trendMap[key] = { income: 0, expenses: 0, saved: 0 };
      trendMap[key][kind] += amount;
    }
  }

  const monthlyTrend = Object.entries(trendMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([start, v]) => ({ start, ...v }));

  const recentTransactions = [...data.transactions]
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
    .map(toTransaction);

  const activeDebtsTotal = data.debts.filter((d) => d.is_active).reduce((sum, d) => sum + d.current_balance, 0);
  const goalsSaved = data.savingsGoals.reduce((sum, g) => sum + g.current_amount, 0);
  const totalTarget = data.savingsGoals.reduce((sum, g) => sum + g.target_amount, 0);
  const pendingBills = ((data as any).bills ?? []).filter((item: BillItem) => item.item_type === 'bill' && item.status === 'pending');
  const upcomingBills = [...pendingBills]
    .sort((a: BillItem, b: BillItem) => (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31'))
    .slice(0, 5);

  const debtPayments = data.debts
    .filter((d) => d.is_active && d.current_balance > 0)
    .reduce((sum, d) => sum + (d.minimum_payment > 0
      ? Math.min(d.minimum_payment, d.current_balance)
      : d.current_balance * 0.05), 0);
  const cash = opening + totalIncome + totalBorrowed - totalExpenses - owedBack;
  const owedToYou = lendingSummary(today);
  const balance = cash - totalSaved;
  const setAside = demoReserves().reduce((sum, r) => sum + r.amount, 0);
  const reserved = reservedTotals(
    demoStates(today),
    pendingBills
      .filter((b: BillItem) => !!b.due_date && b.due_date <= today)
      .map((b: BillItem) => ({ category_id: b.category_id, amount: b.amount })),
    setAside,
  );
  const dueDebts = data.debts
    .filter((d) => d.is_active && d.current_balance > 0 && d.due_date)
    .map((d) => ({
      id: d.id, name: d.name, due_day: d.due_date!, minimum_payment: d.minimum_payment,
      paid_this_month: data.transactions.some(
        (t) => t.debt_id === d.id && t.type === 'expense' && t.date.slice(0, 7) === today.slice(0, 7)),
    }));

  const insights = buildInsights({
    today,
    paydays,
    paidOn,
    joined: demoJoined(),
    rows: data.transactions.map((t) => {
      const cat = categoryById(t.category_id);
      return {
        date: t.date, type: t.type, amount: t.amount, category_id: t.category_id,
        name: cat?.name ?? null, icon: cat?.icon ?? null, budget_group: cat?.budget_group ?? null,
        from_reserve: !!t.reserve_id,
        committed: !!t.debt_id || billPaidBy(t.id)?.item_type === 'bill',
      };
    }),
    limits: [...data.budgets]
      .sort((a, b) => limitDate(a).localeCompare(limitDate(b)))
      .map((b) => ({ category_id: b.category_id, amount: b.amount, rollover: !!b.rollover, date: limitDate(b) })),
    bills: pendingBills.map((b: BillItem) => ({ due_date: b.due_date })),
    debtPayments,
    totalDebt: activeDebtsTotal,
    moneyKept: Math.max(cash, goalsSaved),
    owedToUser: owedToYou.total,
  });
  const nextPayday = periodStart(index + 1, paydays, paidOn, demoJoined());
  const outlook = buildOutlook({
    today,
    next_payday: nextPayday,
    balance,
    setAside,
    kept: data.savingsGoals.filter((g) => g.spend_from && g.current_amount > 0)
      .map((g) => ({ name: g.name, amount: g.current_amount, from: g.spend_from! })),
    entries: data.transactions.map((t) => ({
      date: t.date, type: t.type, amount: t.amount, budget_group: categoryById(t.category_id)?.budget_group ?? null,
    })),
    now: buildPlan(planInput(today)),
    next: buildPlan(planInput(nextPayday)),
    debts: data.debts.filter((d) => d.is_active).map((d) => ({
      id: d.id, name: d.name, balance: d.current_balance, annualRate: d.interest_rate, minPayment: d.minimum_payment,
    })),
  });

  return {
    period: { ...period, next_payday: nextPayday, paydays },
    total_balance: balance,
    reserved,
    free_to_spend: Math.round((outlook.balance_today + outlook.kept.reduce((sum, k) => sum + k.amount, 0) - reserved.total) * 100) / 100,
    outlook,
    due_debts: dueDebts,
    total_income: totalIncome,
    total_expenses: totalExpenses,
    total_saved: totalSaved,
    monthly_income: monthlyIncome,
    monthly_borrowed: monthlyBorrowed,
    monthly_lent: monthlyLent,
    monthly_repaid: monthlyRepaid,
    owed_to_you: owedToYou,
    budget_income: paydays.length ? monthlyIncome : budgetIncome,
    monthly_expenses: monthlyExpenses,
    monthly_saved: monthlySaved,
    // A monthly bill that ends counts every payment it has left.
    pending_bills_total: pendingBills.reduce((sum: number, item: BillItem) => sum + item.amount * (item.repeat_left || 1), 0),
    pending_bills_count: pendingBills.length,
    upcoming_bills: upcomingBills,
    health_score: insights.health.score,
    health_factors: insights.health.factors,
    current: insights.current,
    overall: insights.overall,
    recorded: insights.recorded,
    month_trend: insights.months,
    spending_by_category: insights.current.categories.map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] })),
    monthly_trend: monthlyTrend,
    recent_transactions: recentTransactions,
    active_debts_total: activeDebtsTotal,
    savings_progress: totalTarget > 0 ? Math.round((goalsSaved / totalTarget) * 100) : 0,
  };
}

function getCategories(type?: string): Promise<Category[]> {
  return delay().then(() => {
    let cats = getDemoData().categories;
    if (type) cats = cats.filter((c) => c.type === type || c.type === 'both');
    const { transactions } = getDemoData();
    const bills: BillItem[] = (getDemoData() as any).bills ?? [];
    return cats.map((c) => ({
      ...c,
      use_count: transactions.filter((t) => t.category_id === c.id).length
        + bills.filter((b) => b.category_id === c.id && b.status === 'pending').length,
    })).sort((a, b) => {
      const g = (a.budget_group ?? '').localeCompare(b.budget_group ?? '');
      const groupCmp = a.budget_group === null && b.budget_group === null ? 0 : a.budget_group === null ? -1 : b.budget_group === null ? 1 : g;
      return groupCmp !== 0 ? groupCmp : a.name.localeCompare(b.name);
    });
  });
}

const nameTaken = (name: string, exceptId = 0) => getDemoData().categories
  .some((c) => c.id !== exceptId && c.type !== 'income' && c.name.toLowerCase() === name.toLowerCase());

function createCategory(data: CategoryDTO): Promise<Category> {
  return delay().then(() => {
    if (nameTaken(data.name)) throw new Error('You already have a category with that name');
    const category = {
      id: nextCategoryId(), name: data.name, icon: data.icon || '🏷️', type: 'expense' as const, budget_group: data.budget_group,
    };
    getDemoData().categories.push(category);
    saveDemoData();
    return { ...category };
  });
}

function updateCategory(id: number, data: Partial<CategoryDTO>): Promise<Category> {
  return delay().then(() => {
    const category = getDemoData().categories.find((c) => c.id === id && c.type !== 'income');
    if (!category) throw new Error('Category not found');
    if (data.name && nameTaken(data.name, id)) throw new Error('You already have a category with that name');
    if (data.name) category.name = data.name;
    if (data.icon) category.icon = data.icon;
    if (data.budget_group) category.budget_group = data.budget_group;
    saveDemoData();
    return { ...category };
  });
}

function deleteCategory(id: number, moveTo?: number): Promise<{ message: string; id: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const index = store.categories.findIndex((c) => c.id === id && c.type !== 'income');
    if (index === -1) throw new Error('Category not found');
    store.categories.splice(index, 1);
    const records = [...store.transactions, ...(((store as any).bills ?? []) as BillItem[])];
    for (const record of records) {
      if (record.category_id === id) record.category_id = moveTo ?? null;
    }
    store.budgets = store.budgets.filter((b) => b.category_id !== id);
    saveDemoData();
    return { message: 'Category deleted', id };
  });
}

// ── Transactions ─────────────────────────────────────────────────────────────

function getTransactions(params?: Record<string, string>): Promise<PaginatedTransactions> {
  return delay().then(() => {
    const data = getDemoData();
    let filtered = data.transactions;

    if (params?.type) filtered = filtered.filter((t) => t.type === params.type);
    if (params?.category_id) filtered = filtered.filter((t) => t.category_id === Number(params.category_id));
    if (params?.from) filtered = filtered.filter((t) => t.date >= params.from);
    if (params?.to) filtered = filtered.filter((t) => t.date <= params.to);
    if (params?.search) {
      const q = params.search.toLowerCase();
      filtered = filtered.filter((t) => {
        const cat = categoryById(t.category_id);
        return (t.description ?? '').toLowerCase().includes(q) || (cat?.name ?? '').toLowerCase().includes(q);
      });
    }

    const sorted = [...filtered].sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));

    const rawLimit = parseInt(params?.limit ?? '', 10);
    const rawOffset = parseInt(params?.offset ?? '', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_LIMIT) : DEFAULT_LIMIT;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    return {
      data: sorted.slice(offset, offset + limit).map(toTransaction),
      total: sorted.length,
      limit,
      offset,
    };
  });
}

/** Categories sort income and spending; borrowed and lent money is neither. */
const hasCategory = (type: EntryType) => type === 'income' || type === 'expense';

function createTransaction(data: CreateTransactionDTO): Promise<Transaction> {
  return delay().then(() => {
    const store = getDemoData();
    let debtId = data.debt_id ?? null;
    if (debtId && !store.debts.some((d) => d.id === debtId)) throw new Error('Debt not found');
    if (data.new_debt) {
      debtId = store.nextIds.debt++;
      store.debts.push({
        id: debtId, name: (data.description || 'Borrowed money').slice(0, 100), total_amount: data.amount,
        current_balance: data.amount, interest_rate: 0, minimum_payment: 0, due_date: null, is_active: true,
      });
    }
    const loan = data.type === 'lent' || data.type === 'repaid' ? loanForEntry({ ...data, type: data.type }) : null;
    const tx: DemoTransaction = {
      id: store.nextIds.transaction++,
      type: data.type,
      amount: data.amount,
      category_id: hasCategory(data.type) ? data.category_id ?? null : null,
      description: data.description || (loan ? (data.type === 'lent' ? `Lent to ${loan.name}` : `${loan.name} paid me back`) : null),
      date: data.date || todayString(),
      created_at: new Date().toISOString(),
      wallet_id: data.wallet_id ?? null,
      debt_id: debtId,
      loan_id: loan?.id ?? null,
    };
    store.transactions.push(tx);
    if (debtId && !data.new_debt) applyPaymentChange(tx, paymentEffect(tx));
    saveDemoData();
    return toTransaction(tx);
  });
}

function updateTransaction(id: number, data: UpdateTransactionDTO): Promise<Transaction> {
  return delay().then(() => {
    const store = getDemoData();
    const tx = store.transactions.find((t) => t.id === id);
    if (!tx) throw new Error('Transaction not found');
    const before = paymentEffect(tx);
    const typeBefore = tx.type;
    // Checked first, so a refused change leaves the entry as it was.
    const nextType = data.type ?? tx.type;
    const loanBefore = tx.loan_id ?? null;
    let loanId: number | null = null;
    if (nextType === 'lent' || nextType === 'repaid') {
      const amount = data.amount ?? tx.amount;
      const counted = tx.type === 'repaid' ? tx : undefined;
      if (data.loan_id || data.new_loan || nextType !== tx.type) loanId = loanForEntry({ ...data, type: nextType, amount }, counted).id;
      else {
        loanId = loanBefore;
        if (loanId && nextType === 'repaid' && amount > tx.amount) loanForEntry({ type: nextType, amount, loan_id: loanId }, counted);
      }
    }
    if (data.type !== undefined) tx.type = data.type;
    if (data.amount !== undefined) tx.amount = data.amount;
    if (data.category_id !== undefined) tx.category_id = data.category_id;
    if (!hasCategory(tx.type)) tx.category_id = null;
    if (data.description !== undefined) tx.description = data.description ?? null;
    if (data.date !== undefined && data.date) tx.date = data.date;
    if (data.wallet_id !== undefined) tx.wallet_id = data.wallet_id;
    if (tx.type === typeBefore) {
      applyPaymentChange(tx, paymentEffect(tx) - before);
      const bill = tx.type === 'expense' ? billPaidBy(id) : undefined;
      if (bill) {
        bill.amount = tx.amount;
        bill.category_id = tx.category_id;
      }
    } else {
      // Turned into another type: it no longer pays, or adds to, anything.
      applyPaymentChange({ ...tx, type: typeBefore }, -before);
      reopenPaidBill(id);
      tx.debt_id = null;
      tx.savings_goal_id = null;
      tx.reserve_id = null;
    }
    tx.loan_id = loanId;
    if (loanId !== loanBefore) tidyLoan(loanBefore);
    saveDemoData();
    return toTransaction(tx);
  });
}

function deleteTransaction(id: number): Promise<{ message: string; id: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const idx = store.transactions.findIndex((t) => t.id === id);
    if (idx === -1) throw new Error('Transaction not found');
    reopenPaidBill(id);
    applyPaymentChange(store.transactions[idx], -paymentEffect(store.transactions[idx]));
    const [removed] = store.transactions.splice(idx, 1);
    tidyLoan(removed.loan_id);
    saveDemoData();
    return { message: 'Transaction deleted', id };
  });
}

// ── Budgets ──────────────────────────────────────────────────────────────────

/** The day a limit was set for, which places it in a period. */
const limitDate = (b: { month: number; year: number; start_day?: number }) =>
  `${b.year}-${String(b.month).padStart(2, '0')}-${String(b.start_day ?? 1).padStart(2, '0')}`;

/** Limits dated inside a period, the latest first. */
function limitsIn(period: { start: string; end: string }) {
  return getDemoData().budgets
    .filter((b) => limitDate(b) >= period.start && limitDate(b) <= period.end)
    .sort((a, b) => limitDate(b).localeCompare(limitDate(a)));
}

/**
 * The year, month and day a new limit for the period around `date` is filed
 * under: its scheduled payday, which stays inside it however early pay arrives.
 */
function filedUnder(date: string) {
  const paydays = demoPaydays();
  const [year, month, start_day] = scheduledPayday(periodIndex(date, paydays, demoPaidOn(), demoJoined()), paydays)
    .split('-').map(Number);
  return { year, month, start_day };
}

function demoStates(date: string): CategoryState[] {
  const { budgets, transactions } = getDemoData();
  const paydays = demoPaydays();
  const paidOn = demoPaidOn();
  const limits = [...budgets]
    .sort((a, b) => limitDate(a).localeCompare(limitDate(b)))
    .map((b) => ({ ...b, rollover: !!b.rollover, period: periodIndex(limitDate(b), paydays, paidOn, demoJoined()) }));
  // Spending from money set aside by hand was never part of a limit.
  const spent = transactions
    .filter((t) => t.type === 'expense' && !t.reserve_id && t.category_id !== null)
    .map((t) => ({ category_id: t.category_id!, total: t.amount, period: periodIndex(t.date, paydays, paidOn, demoJoined()) }));
  return categoryStates(limits, spent, periodIndex(date, paydays, paidOn, demoJoined()));
}

function getBudgets(date?: string): Promise<BudgetsResponse> {
  return delay().then(() => {
    const day = date || todayString();
    const paydays = demoPaydays();
    const period = periodAt(day, paydays, demoPaidOn(), demoJoined());
    const limits = limitsIn(period);

    const rows = demoStates(day).map((state) => {
      const limit = limits.find((b) => b.category_id === state.category_id);
      const cat = categoryById(state.category_id);
      return {
        id: limit?.id ?? null,
        category_id: state.category_id,
        category_name: cat?.name,
        category_icon: cat?.icon,
        budget_group: cat?.budget_group ?? undefined,
        amount: state.amount,
        carried: state.carried,
        spent: state.spent,
        rollover: state.rollover,
      };
    });

    const totalBudget = rows.reduce((sum, b) => sum + b.amount, 0);
    const allocations: BudgetAllocation[] = (getDemoData() as any).allocations ?? [
      { group_key: 'needs', percentage: 50 },
      { group_key: 'wants', percentage: 30 },
      { group_key: 'savings', percentage: 20 },
    ];
    const groups: Record<string, { budget: number; spent: number; target_pct: number }> = {};
    allocations.forEach(a => { groups[a.group_key] = { budget: 0, spent: 0, target_pct: a.percentage }; });
    rows.forEach((b) => {
      let group = b.budget_group as string | null;
      if (group === 'debt_payments' && !groups[group]) group = 'savings';
      if (group === 'tithes' && !groups[group]) group = 'wants';
      if (group && groups[group]) {
        groups[group].budget += b.amount;
        groups[group].spent += b.spent ?? 0;
      }
    });

    const join = joinChoice(day, paydays, demoPaidOn(), demoJoined());
    return { data: rows, period: { ...period, paydays }, join, total_budget: totalBudget, allocations, groups };
  });
}

function createBudget(data: CreateBudgetDTO): Promise<BudgetsResponse['data'][number]> {
  return delay().then(() => {
    const store = getDemoData();
    const period = periodAt(data.date || todayString(), demoPaydays(), demoPaidOn(), demoJoined());
    let b = limitsIn(period).find((x) => x.category_id === data.category_id);
    if (b) {
      b.amount = data.amount;
      if (data.rollover !== undefined) b.rollover = data.rollover;
    } else {
      b = { id: store.nextIds.budget++, category_id: data.category_id, amount: data.amount, rollover: !!data.rollover, ...filedUnder(period.start) };
      store.budgets.push(b);
    }
    saveDemoData();
    return { ...b };
  });
}

function copyBudgets(date: string): Promise<{ copied: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const paydays = demoPaydays();
    const period = periodAt(date, paydays, demoPaidOn(), demoJoined());
    const latest = store.budgets.map(limitDate).filter((day) => day < period.start).sort().pop();
    if (!latest) return { copied: 0 };
    const present = new Set(limitsIn(period).map((b) => b.category_id));
    let copied = 0;
    for (const b of limitsIn(periodAt(latest, paydays, demoPaidOn(), demoJoined()))) {
      if (present.has(b.category_id)) continue;
      present.add(b.category_id);
      store.budgets.push({ ...b, id: store.nextIds.budget++, ...filedUnder(period.start) });
      copied++;
    }
    saveDemoData();
    return { copied };
  });
}

function setPaydays(days: number[]): Promise<{ days: number[] }> {
  return delay().then(() => {
    getDemoData().paydays = [...days].sort((a, b) => a - b);
    saveDemoData();
    return { days: demoPaydays() };
  });
}

function joinPeriods(date: string, joined: boolean): Promise<{ joined: boolean }> {
  return delay().then(() => {
    const choice = joinChoice(date, demoPaydays(), demoPaidOn(), demoJoined());
    if (!choice) throw new Error('This period cannot be joined with the next one');
    const others = demoJoined().filter((day) => day !== choice.payday);
    getDemoData().joinedPaydays = joined ? [...others, choice.payday] : others;
    saveDemoData();
    return { joined };
  });
}

function deleteBudget(id: number): Promise<{ message: string; id: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const idx = store.budgets.findIndex((b) => b.id === id);
    if (idx === -1) throw new Error('Budget not found');
    store.budgets.splice(idx, 1);
    saveDemoData();
    return { message: 'Budget deleted', id };
  });
}

function suggestBudgets(income: number): Promise<BudgetSuggestion> {
  return delay().then(() => {
    const allocations: BudgetAllocation[] = (getDemoData() as any).allocations ?? [
      { group_key: 'needs', percentage: 50 },
      { group_key: 'wants', percentage: 30 },
      { group_key: 'savings', percentage: 20 },
    ];
    const suggestion: Record<string, { amount: number; percentage: number; description: string }> = {};
    const descs: Record<string, string> = {
      needs: 'Essential expenses: rent, food, utilities, transport',
      wants: 'Non-essentials: dining out, entertainment, shopping',
      tithes: 'Tithes and charitable giving',
      savings: 'Savings, investments',
      debt_payments: 'Debt payoff payments',
    };
    allocations.forEach(a => {
      suggestion[a.group_key] = { amount: income * a.percentage / 100, percentage: a.percentage, description: descs[a.group_key] ?? '' };
    });
    const categories = getDemoData().categories
      .filter((c) => c.type === 'expense' && c.budget_group !== null)
      .sort((a, b) => (a.budget_group ?? '').localeCompare(b.budget_group ?? '') || a.name.localeCompare(b.name));
    return { total_income: income, allocations, suggestion, categories };
  });
}

// ── Debts ────────────────────────────────────────────────────────────────────

function getDebts(): Promise<DebtsResponse> {
  return delay().then(() => {
    const debts = getDemoData().debts;
    const totalDebt = debts.filter((d) => d.is_active).reduce((sum, d) => sum + d.current_balance, 0);
    return { data: debts.map(toDebt), total_debt: totalDebt, count: debts.length };
  });
}

function createDebt(data: CreateDebtDTO): Promise<Debt> {
  return delay().then(() => {
    const store = getDemoData();
    const debt: DemoDebt = {
      id: store.nextIds.debt++,
      name: data.name,
      total_amount: data.total_amount,
      current_balance: data.current_balance,
      interest_rate: data.interest_rate,
      minimum_payment: data.minimum_payment,
      due_date: data.due_date ?? null,
      is_active: true,
    };
    store.debts.push(debt);
    saveDemoData();
    return toDebt(debt);
  });
}

function updateDebt(id: number, data: UpdateDebtDTO): Promise<Debt> {
  return delay().then(() => {
    const store = getDemoData();
    const debt = store.debts.find((d) => d.id === id);
    if (!debt) throw new Error('Debt not found');
    if (data.name !== undefined) debt.name = data.name;
    if (data.total_amount !== undefined) debt.total_amount = data.total_amount;
    if (data.current_balance !== undefined) debt.current_balance = data.current_balance;
    if (data.interest_rate !== undefined) debt.interest_rate = data.interest_rate;
    if (data.minimum_payment !== undefined) debt.minimum_payment = data.minimum_payment;
    if (data.due_date !== undefined) debt.due_date = data.due_date;
    if (data.is_active !== undefined) debt.is_active = data.is_active;
    saveDemoData();
    return toDebt(debt);
  });
}

function deleteDebt(id: number): Promise<{ message: string; id: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const idx = store.debts.findIndex((d) => d.id === id);
    if (idx === -1) throw new Error('Debt not found');
    store.debts.splice(idx, 1);
    saveDemoData();
    return { message: 'Debt deleted', id };
  });
}

function payDebt(id: number, amount: number, details: PaymentDetails = {}): Promise<{ debt: Debt; transaction: Transaction }> {
  return delay().then(() => {
    const debt = getDemoData().debts.find((d) => d.id === id);
    if (!debt) throw new Error('Debt not found');
    if (!(amount > 0)) throw new Error('Amount must be greater than 0');
    if (amount > debt.current_balance) throw new Error('That is more than the balance left on this debt');
    debt.current_balance = Math.round((debt.current_balance - amount) * 100) / 100;
    debt.is_active = debt.current_balance > 0;
    const tx = addExpense(amount, details.category_id || categoryForGroup('debt_payments', 'Debt Payment', '💳'),
      details.description || `Debt payment: ${debt.name}`, details.date || todayString(),
      { debt_id: debt.id, wallet_id: details.wallet_id ?? null });
    saveDemoData();
    return { debt: toDebt(debt), transaction: toTransaction(tx) };
  });
}

function getPayoffPlan(method: string, extraPayment = 0): Promise<PayoffPlan> {
  return delay().then(() =>
    calculatePayoff(
      getDemoData().debts
        .filter((d) => d.is_active)
        .map((d) => ({ name: d.name, balance: d.current_balance, annualRate: d.interest_rate, minPayment: d.minimum_payment })),
      method as 'snowball' | 'avalanche',
      extraPayment,
    ),
  );
}

// ── Savings ──────────────────────────────────────────────────────────────────

function getSavings(): Promise<SavingsResponse> {
  return delay().then(() => {
    const goals = [...getDemoData().savingsGoals].sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || b.id - a.id);
    const totalSaved = goals.reduce((sum, g) => sum + g.current_amount, 0);
    const totalTarget = goals.reduce((sum, g) => sum + g.target_amount, 0);
    return {
      data: goals.map(toSavingsGoal),
      total_saved: totalSaved,
      total_target: totalTarget,
      overall_progress: totalTarget > 0 ? Math.round((totalSaved / totalTarget) * 100) : 0,
    };
  });
}

function createSavingsGoal(data: CreateSavingsGoalDTO): Promise<SavingsGoal> {
  return delay().then(() => {
    const store = getDemoData();
    const goal: DemoSavingsGoal = {
      id: store.nextIds.savingsGoal++,
      name: data.name,
      target_amount: data.target_amount,
      current_amount: data.current_amount ?? 0,
      deadline: data.deadline ?? null,
      spend_from: data.spend_from ?? null,
      icon: data.icon || '🎯',
      is_completed: (data.current_amount ?? 0) >= data.target_amount,
    };
    store.savingsGoals.push(goal);
    saveDemoData();
    return toSavingsGoal(goal);
  });
}

function updateSavingsGoal(id: number, data: UpdateSavingsGoalDTO): Promise<SavingsGoal> {
  return delay().then(() => {
    const store = getDemoData();
    const goal = store.savingsGoals.find((g) => g.id === id);
    if (!goal) throw new Error('Savings goal not found');
    if (data.name !== undefined) goal.name = data.name;
    if (data.target_amount !== undefined) goal.target_amount = data.target_amount;
    if (data.current_amount !== undefined) goal.current_amount = data.current_amount;
    if (data.deadline !== undefined) goal.deadline = data.deadline;
    if (data.spend_from !== undefined) goal.spend_from = data.spend_from;
    if (data.icon !== undefined) goal.icon = data.icon;
    if (data.is_completed !== undefined) goal.is_completed = data.is_completed;
    else if (data.current_amount !== undefined || data.target_amount !== undefined) {
      goal.is_completed = goal.current_amount >= goal.target_amount;
    }
    saveDemoData();
    return toSavingsGoal(goal);
  });
}

function deleteSavingsGoal(id: number): Promise<{ message: string; id: number }> {
  return delay().then(() => {
    const store = getDemoData();
    const idx = store.savingsGoals.findIndex((g) => g.id === id);
    if (idx === -1) throw new Error('Savings goal not found');
    store.savingsGoals.splice(idx, 1);
    saveDemoData();
    return { message: 'Savings goal deleted', id };
  });
}

function contributeSavings(id: number, amount: number, record = true, details: PaymentDetails = {}): Promise<SavingsGoal> {
  return delay().then(() => {
    const store = getDemoData();
    const goal = store.savingsGoals.find((g) => g.id === id);
    if (!goal) throw new Error('Savings goal not found');
    goal.current_amount += amount;
    goal.is_completed = goal.current_amount >= goal.target_amount;
    if (record) {
      addExpense(amount, categoryForGroup('savings', 'Savings', '🏦'), details.description || `Savings: ${goal.name}`,
        details.date || todayString(), { savings_goal_id: goal.id, wallet_id: details.wallet_id ?? null });
    }
    saveDemoData();
    return toSavingsGoal(goal);
  });
}

function withdrawSavings(id: number, amount: number, record = true, details: PaymentDetails = {}): Promise<SavingsGoal> {
  return delay().then(() => {
    const goal = getDemoData().savingsGoals.find((g) => g.id === id);
    if (!goal) throw new Error('Savings goal not found');
    if (amount > goal.current_amount) throw new Error('That is more than this goal holds');
    goal.current_amount -= amount;
    goal.is_completed = goal.current_amount >= goal.target_amount;
    if (record) {
      const tx = addExpense(amount, categoryForGroup('savings', 'Savings', '🏦'),
        details.description || `Savings withdrawal: ${goal.name}`, details.date || todayString(),
        { savings_goal_id: goal.id, wallet_id: details.wallet_id ?? null });
      tx.type = 'income';
    }
    saveDemoData();
    return toSavingsGoal(goal);
  });
}

function spendReserve(id: number, amount: number, details: PaymentDetails = {}): Promise<{ reserve: Reserve; transaction: Transaction }> {
  return delay().then(() => {
    const reserve = demoReserves().find((r) => r.id === id);
    if (!reserve) throw new Error('Not found');
    if (amount > reserve.amount) throw new Error('That is more than is set aside. Add to it first.');
    reserve.amount -= amount;
    const tx = addExpense(amount, details.category_id ?? 0, details.description || reserve.name,
      details.date || todayString(), { reserve_id: id, wallet_id: details.wallet_id ?? null });
    tx.category_id = details.category_id ?? null;
    saveDemoData();
    return { reserve: { ...reserve }, transaction: toTransaction(tx) };
  });
}

// ── Advisor ──────────────────────────────────────────────────────────────────

function buildAdvisorReply(userMessage: string): string {
  const match = findBestResponse(userMessage);
  if (match) return match.response;

  const store = getDemoData();
  const activeDebts = store.debts.filter((d) => d.is_active);
  const totalDebt = activeDebts.reduce((sum, d) => sum + d.current_balance, 0);
  const totalSaved = store.savingsGoals.reduce((sum, g) => sum + g.current_amount, 0);

  return `That's a great question! I don't have a canned answer for that exact topic in this offline demo (the live app uses Google Gemini for open-ended questions like this — that part needs a real API key, so it's disabled here to keep the demo free to run).

Here's a quick snapshot of your demo finances in the meantime:
• Active debt: ₱${totalDebt.toLocaleString()} across ${activeDebts.length} debt${activeDebts.length === 1 ? '' : 's'}
• Total saved toward goals: ₱${totalSaved.toLocaleString()}

Try asking about **budgeting**, **debt payoff**, **saving money**, **investing**, **emergency funds**, or **credit** — those topics have full answers built in. 💡`;
}

function sendMessage(message: string): Promise<ChatMessage> {
  return delay(400).then(() => {
    const store = getDemoData();
    const now = new Date().toISOString();
    store.chatMessages.push({ id: store.nextIds.chat++, role: 'user', content: message, created_at: now });
    const content = buildAdvisorReply(message);
    store.chatMessages.push({ id: store.nextIds.chat++, role: 'advisor', content, created_at: new Date().toISOString() });
    saveDemoData();
    return { role: 'advisor', content };
  });
}

// The demo's answers are built in, so anyone may ask.
function getAdvisorStatus(): Promise<{ enabled: boolean }> {
  return Promise.resolve({ enabled: true });
}

function getChatHistory(): Promise<ChatMessage[]> {
  return delay().then(() => [...getDemoData().chatMessages]);
}

function clearChatHistory(): Promise<{ message: string }> {
  return delay().then(() => {
    getDemoData().chatMessages.length = 0;
    saveDemoData();
    return { message: 'Chat history cleared' };
  });
}

export const mockApi = {
  getDashboard,
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getTransactions,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  getBudgets,
  createBudget,
  deleteBudget,
  copyBudgets,
  setPaydays,
  joinPeriods,
  suggestBudgets,
  getDebts,
  createDebt,
  updateDebt,
  deleteDebt,
  payDebt,
  getPayoffPlan,
  getSavings,
  createSavingsGoal,
  updateSavingsGoal,
  deleteSavingsGoal,
  contributeSavings,
  withdrawSavings,
  ...moneyMockApi,
  spendReserve,
  sendMessage,
  getAdvisorStatus,
  getChatHistory,
  clearChatHistory,

  // Budget allocations (demo stubs)
  getBudgetAllocation: async (): Promise<{ allocations: BudgetAllocation[] }> => {
    await delay();
    const store = getDemoData() as any;
    const allocations: BudgetAllocation[] = store.allocations ?? [
      { group_key: 'needs', percentage: 50 },
      { group_key: 'wants', percentage: 30 },
      { group_key: 'savings', percentage: 20 },
    ];
    return { allocations };
  },
  updateBudgetAllocation: async (allocations: BudgetAllocation[]): Promise<{ ok: boolean; allocations: BudgetAllocation[] }> => {
    await delay();
    const store = getDemoData() as any;
    store.allocations = allocations;
    saveDemoData();
    return { ok: true, allocations };
  },

  // Bills & To-Buy (demo stubs)
  getBills: async (_params?: { item_type?: string; status?: string }): Promise<BillsResponse> => {
    await delay();
    const store = getDemoData() as any;
    const data: BillItem[] = (store.bills ?? []).map(withCategory);
    const pending = data.filter((i: BillItem) => i.status === 'pending');
    return {
      data,
      total_pending_bills: pending.filter((i: BillItem) => i.item_type === 'bill').reduce((s: number, i: BillItem) => s + i.amount * (i.repeat_left || 1), 0),
      total_pending_to_buy: pending.filter((i: BillItem) => i.item_type === 'to_buy').reduce((s: number, i: BillItem) => s + i.amount * (i.repeat_left || 1), 0),
    };
  },
  createBill: async (data: CreateBillDTO): Promise<BillItem> => {
    await delay();
    const store = getDemoData() as any;
    if (!store.bills) store.bills = [];
    const item: BillItem = {
      ...data, id: Date.now(), status: 'pending', created_at: new Date().toISOString(), notes: data.notes ?? null,
      due_date: data.due_date ?? null, category_id: data.category_id ?? null,
      repeat_monthly: !!data.repeat_monthly, repeat_left: data.repeat_monthly ? data.repeat_left ?? null : null,
      repeat_day: null, next_bill_id: null, paid_transaction_id: null,
    };
    store.bills.push(item);
    saveDemoData();
    return withCategory(item);
  },
  updateBill: async (id: number, data: UpdateBillDTO): Promise<BillItem> => {
    await delay();
    const store = getDemoData() as any;
    store.bills = store.bills ?? [];
    const idx = store.bills.findIndex((i: BillItem) => i.id === id);
    if (idx === -1) throw new Error('Not found');
    const { remove_payment: removePayment, ...changes } = data;
    const item: BillItem = { ...store.bills[idx], ...changes };
    if (data.due_date !== undefined && data.due_date !== store.bills[idx].due_date) item.repeat_day = null;
    if (data.repeat_monthly === false) item.repeat_left = null;
    if (data.status === 'pending') {
      if (removePayment && item.paid_transaction_id) {
        const demo = getDemoData();
        demo.transactions = demo.transactions.filter((t) => t.id !== item.paid_transaction_id);
      }
      item.paid_transaction_id = null;
    }
    store.bills[idx] = item;
    if (data.status === 'pending' && item.next_bill_id) removeNextBill(item);
    const payment = getDemoData().transactions.find((t) => t.id === item.paid_transaction_id);
    if (payment && (data.amount !== undefined || data.category_id !== undefined) && item.amount > 0) {
      payment.amount = item.amount;
      payment.category_id = item.category_id;
    }
    saveDemoData();
    return withCategory(item);
  },
  deleteBill: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    const store = getDemoData() as any;
    store.bills = (store.bills ?? []).filter((i: BillItem) => i.id !== id);
    saveDemoData();
    return { message: 'Deleted', id };
  },
  payOrBuyItem: async (id: number, createTransaction = true, details: PaymentDetails & { amount?: number } = {}): Promise<{ item: BillItem; transaction: any }> => {
    await delay();
    const store = getDemoData() as any;
    store.bills = store.bills ?? [];
    const item = store.bills.find((i: BillItem) => i.id === id) as BillItem | undefined;
    if (!item) throw new Error('Not found');
    if (item.status === 'completed') throw new Error('Item has already been completed');
    item.status = 'completed';
    const planned = item.amount;
    item.amount = details.amount ?? planned;
    const paidOn = details.date || todayString();
    if (item.repeat_monthly && !item.next_bill_id && item.repeat_left !== 1) {
      const due = item.due_date || paidOn;
      const day = item.repeat_day || Number(due.slice(8, 10));
      const next: BillItem = {
        ...item, id: Date.now(), amount: planned, status: 'pending', due_date: nextMonthlyDate(due, day),
        repeat_day: day, repeat_left: item.repeat_left ? item.repeat_left - 1 : null, next_bill_id: null, paid_transaction_id: null, created_at: new Date().toISOString(),
      };
      store.bills.push(next);
      item.next_bill_id = next.id;
      // A bill left out of a month's plan stays left out under its new number.
      const planner = store.sections?.planner as PlannerDemo | undefined;
      planner?.excluded.push(...planner.excluded
        .filter((e) => e.source === 'bill' && e.ref_id === item.id)
        .map((e) => ({ ...e, ref_id: next.id })));
    }
    let transaction: Transaction | null = null;
    if (createTransaction && item.amount > 0) {
      const raw = addExpense(item.amount, 0,
        details.description || `${item.item_type === 'bill' ? 'Paid Bill' : 'Purchased Item'}: ${item.name}`,
        paidOn, { wallet_id: details.wallet_id ?? null });
      raw.category_id = details.category_id || item.category_id;
      item.paid_transaction_id = raw.id;
      transaction = toTransaction(raw);
    }
    saveDemoData();
    return { item: withCategory(item), transaction };
  },

  // Feature modules: groceries, tasks, cookbook and meal plan
  ...moduleMockApi,
};
