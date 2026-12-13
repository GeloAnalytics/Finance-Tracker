// A month planned ahead: expected income and spending next to the bills and
// debt payments already on record. No database access.
// Demo mode has a generated copy in client/src/ts/utils/planner.ts; a client
// test runs both on the same input.

import { nextMonthlyDate, periodIndex, periodNumber, scheduledPayday } from './budget-math';

export interface PlanItem {
  id: number;
  kind: 'income' | 'expense';
  name: string;
  category_id: number | null;
  amount: number;
  /** Which pay period of the month it belongs to; null splits it between them. */
  pay_slot: number | null;
}

export type NewPlanItem = Omit<PlanItem, 'id'>;

export interface PlanBill {
  id: number;
  item_type: 'bill' | 'to_buy';
  name: string;
  amount: number;
  due_date: string | null;
  category_id: number | null;
  status: 'pending' | 'completed';
  repeat_monthly: boolean;
  repeat_day: number | null;
  repeat_left: number | null;
  paid_transaction_id: number | null;
}

export interface PlanDebt {
  id: number;
  name: string;
  current_balance: number;
  minimum_payment: number;
  /** Day of the month. */
  due_date: number | null;
  is_active: boolean;
}

export interface PlanTransaction {
  id: number;
  type: 'income' | 'expense';
  amount: number;
  category_id: number | null;
  date: string;
  debt_id: number | null;
  is_salary: boolean;
}

export interface Exclusion {
  source: 'bill' | 'debt';
  ref_id: number;
}

export interface PlanInput {
  /** YYYY-MM */
  month: string;
  today: string;
  paydays: number[];
  paidOn: string[];
  items: PlanItem[];
  /** How many lines the month before has, for offering to copy them. */
  previousItems: number;
  bills: PlanBill[];
  debts: PlanDebt[];
  excluded: Exclusion[];
  transactions: PlanTransaction[];
}

export interface PlanLine {
  source: 'bill' | 'debt';
  ref_id: number;
  kind: 'bill' | 'to_buy' | 'debt';
  name: string;
  date: string | null;
  amount: number;
  category_id: number | null;
  status: 'paid' | 'due' | 'overdue';
  /** A later payment of a monthly bill, not on the bills list itself yet. */
  upcoming: boolean;
  excluded: boolean;
  slot: number | null;
}

export interface PlanPeriod {
  slot: number;
  start: string;
  end: string;
}

export interface PlanTotals {
  income: number;
  bills: number;
  spending: number;
  left: number;
}

export interface Plan {
  month: string;
  from: string;
  to: string;
  /** The month has begun, so there is something to compare against. */
  started: boolean;
  paydays: number[];
  periods: (PlanPeriod & PlanTotals)[];
  items: PlanItem[];
  previous_items: number;
  lines: PlanLine[];
  totals: PlanTotals;
  actual: { income: number; bills_paid: number; spending: number; unplanned: number } | null;
  categories: { category_id: number; planned: number; bills: number; actual: number }[];
  /** Overdue bills from before this month, which are not counted in it. */
  unpaid_earlier: { count: number; total: number };
  /** Pending bills with no due date, which belong to no month. */
  undated: number;
}

const round = (value: number) => Math.round(value * 100) / 100;
const sum = <T>(rows: T[], of: (row: T) => number) => round(rows.reduce((total, row) => total + of(row), 0));
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const isoDay = (number: number) => new Date(number * 86_400_000).toISOString().slice(0, 10);

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

const lastDay = (month: string) => {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
};

/**
 * The days a month's plan covers. By the calendar that is the month itself.
 * By pay, it is the pay periods whose middle falls in the month, so with
 * paydays on the 15th and 30th December runs from 30 November to 29 December.
 */
export function planRange(month: string, paydays: number[], paidOn: string[] = []) {
  if (!paydays.length) {
    const from = `${month}-01`;
    const to = `${month}-${lastDay(month)}`;
    return { from, to, periods: [{ slot: 1, start: from, end: to }] };
  }
  const anchor = periodIndex(`${month}-15`, paydays, paidOn);
  const periods: PlanPeriod[] = [];
  for (let index = anchor - paydays.length - 1; index <= anchor + paydays.length + 1; index++) {
    const { start, end } = periodNumber(index, paydays, paidOn);
    const middle = isoDay(Math.floor((dayNumber(start) + dayNumber(end)) / 2));
    if (middle.startsWith(month)) periods.push({ slot: periods.length + 1, start, end });
  }
  return { from: periods[0].start, to: periods[periods.length - 1].end, periods };
}

/** The date within the range that falls on `day` of its month. */
function dayInRange(day: number, from: string, to: string): string | null {
  for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = shiftMonth(month, 1)) {
    const date = `${month}-${String(Math.min(day, lastDay(month))).padStart(2, '0')}`;
    if (date >= from && date <= to) return date;
  }
  return null;
}

/** An amount shared between `count` parts, to the centavo. */
function split(amount: number, count: number): number[] {
  const cents = Math.round(amount * 100);
  return Array.from({ length: count }, (_, i) => (Math.floor(cents / count) + (i < cents % count ? 1 : 0)) / 100);
}

function billLines(input: PlanInput, from: string, to: string) {
  const lines: Omit<PlanLine, 'excluded' | 'slot'>[] = [];
  const unpaid = { count: 0, total: 0 };
  let undated = 0;

  for (const bill of input.bills) {
    const pending = bill.status === 'pending';
    if (!bill.due_date) {
      if (pending) undated++;
      continue;
    }
    const line = (date: string, upcoming: boolean) => lines.push({
      source: 'bill', ref_id: bill.id, kind: bill.item_type, name: bill.name, date, amount: bill.amount,
      category_id: bill.category_id, upcoming,
      status: !pending && !upcoming ? 'paid' : date < input.today ? 'overdue' : 'due',
    });

    if (bill.due_date >= from && bill.due_date <= to) line(bill.due_date, false);
    else if (pending && bill.due_date < from && bill.due_date < input.today) {
      unpaid.count++;
      unpaid.total = round(unpaid.total + bill.amount);
    }

    if (!pending || !bill.repeat_monthly) continue;
    const day = bill.repeat_day || Number(bill.due_date.slice(8, 10));
    let date = bill.due_date;
    // repeat_left counts this payment too.
    for (let later = 1; later < (bill.repeat_left ?? Infinity); later++) {
      date = nextMonthlyDate(date, day);
      if (date > to) break;
      if (date >= from) line(date, true);
    }
  }
  return { lines, unpaid, undated };
}

function debtLines(input: PlanInput, from: string, to: string) {
  const lines: Omit<PlanLine, 'excluded' | 'slot'>[] = [];
  for (const debt of input.debts) {
    const paid = sum(
      input.transactions.filter((t) => t.debt_id === debt.id && t.date >= from && t.date <= to),
      (t) => t.amount,
    );
    // A debt paid off within the month still belongs to it.
    const open = debt.is_active && debt.current_balance > 0;
    if (!open && !paid) continue;
    const amount = round(Math.min(debt.minimum_payment, debt.current_balance + paid));
    if (amount <= 0) continue;
    const date = debt.due_date ? dayInRange(debt.due_date, from, to) : null;
    lines.push({
      source: 'debt', ref_id: debt.id, kind: 'debt', name: debt.name, date, amount, category_id: null, upcoming: false,
      status: paid >= amount ? 'paid' : date && date < input.today ? 'overdue' : 'due',
    });
  }
  return lines;
}

export function buildPlan(input: PlanInput): Plan {
  const { from, to, periods } = planRange(input.month, input.paydays, input.paidOn);
  const bills = billLines(input, from, to);
  const excluded = new Set(input.excluded.map((e) => `${e.source}:${e.ref_id}`));
  const lines: PlanLine[] = [...bills.lines, ...debtLines(input, from, to)]
    .map((line) => ({
      ...line,
      excluded: excluded.has(`${line.source}:${line.ref_id}`),
      slot: periods.find((p) => line.date !== null && line.date >= p.start && line.date <= p.end)?.slot ?? null,
    }))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name));
  const counted = lines.filter((line) => !line.excluded);

  // Anything not tied to one pay period is shared between them.
  const shares = periods.map(() => ({ income: 0, bills: 0, spending: 0 }));
  const place = (key: 'income' | 'bills' | 'spending', amount: number, slot: number | null) => {
    if (slot !== null && slot <= periods.length) shares[slot - 1][key] += amount;
    else split(amount, periods.length).forEach((part, i) => { shares[i][key] += part; });
  };
  for (const item of input.items) place(item.kind === 'income' ? 'income' : 'spending', item.amount, item.pay_slot);
  for (const line of counted) place('bills', line.amount, line.slot);

  const totalled = (income: number, billsDue: number, spending: number): PlanTotals => ({
    income: round(income), bills: round(billsDue), spending: round(spending), left: round(income - billsDue - spending),
  });
  const incomeItems = input.items.filter((i) => i.kind === 'income');
  const expenseItems = input.items.filter((i) => i.kind === 'expense');
  const totals = totalled(sum(incomeItems, (i) => i.amount), sum(counted, (l) => l.amount), sum(expenseItems, (i) => i.amount));

  // Bill and debt payments are already counted as bills, not as spending.
  const billPayments = new Set(input.bills.map((b) => b.paid_transaction_id).filter((id) => id !== null));
  const inRange = input.transactions.filter((t) => t.date >= from && t.date <= to);
  const spent = inRange.filter((t) => t.type === 'expense' && t.debt_id === null && !billPayments.has(t.id));

  const categoryIds = new Set<number>();
  for (const item of expenseItems) if (item.category_id !== null) categoryIds.add(item.category_id);
  const categories = [...categoryIds].map((id) => ({
    category_id: id,
    planned: sum(expenseItems.filter((i) => i.category_id === id), (i) => i.amount),
    bills: sum(counted.filter((l) => l.category_id === id), (l) => l.amount),
    actual: sum(spent.filter((t) => t.category_id === id), (t) => t.amount),
  }));

  const started = from <= input.today;
  return {
    month: input.month,
    from,
    to,
    started,
    paydays: input.paydays,
    periods: periods.map((p, i) => ({ ...p, ...totalled(shares[i].income, shares[i].bills, shares[i].spending) })),
    items: input.items,
    previous_items: input.previousItems,
    lines,
    totals,
    actual: started ? {
      income: sum(inRange.filter((t) => t.type === 'income'), (t) => t.amount),
      bills_paid: sum(counted.filter((l) => l.status === 'paid'), (l) => l.amount),
      spending: sum(spent, (t) => t.amount),
      unplanned: sum(spent.filter((t) => t.category_id === null || !categoryIds.has(t.category_id)), (t) => t.amount),
    } : null,
    categories,
    unpaid_earlier: bills.unpaid,
    undated: bills.undated,
  };
}

export interface LatestLimit {
  category_id: number;
  amount: number;
}

/**
 * Lines to start a plan from the account's own records: the last salary of
 * each payday, and what each category usually takes in a month outside bills
 * and debts. A category with no spending yet uses its latest limit. Nothing
 * the plan already has is suggested again.
 */
export function suggestItems(input: PlanInput, limits: LatestLimit[]): NewPlanItem[] {
  const { paydays, paidOn } = input;
  const { periods } = planRange(input.month, paydays, paidOn);
  const suggestions: NewPlanItem[] = [];
  const income = (amount: number, slot: number | null) =>
    suggestions.push({ kind: 'income', name: 'Salary', category_id: null, amount: round(amount), pay_slot: slot });

  if (!input.items.some((i) => i.kind === 'income')) {
    const salaries = input.transactions
      .filter((t) => t.type === 'income' && t.is_salary && t.date <= input.today)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!paydays.length) {
      const month = salaries[salaries.length - 1]?.date.slice(0, 7);
      if (month) income(sum(salaries.filter((t) => t.date.startsWith(month)), (t) => t.amount), null);
    } else {
      // Which of the month's paydays a period belongs to.
      const payday = (date: string) => periodIndex(date, paydays, paidOn) % paydays.length;
      for (const period of periods) {
        const same = salaries.filter((t) => payday(t.date) === payday(period.start));
        const latest = same[same.length - 1];
        if (!latest) continue;
        const index = periodIndex(latest.date, paydays, paidOn);
        // Salary paid in two parts within one period is added together.
        income(sum(same.filter((t) => periodIndex(t.date, paydays, paidOn) === index), (t) => t.amount),
          periods.length > 1 ? period.slot : null);
      }
    }
  }

  const planned = new Set(input.items.filter((i) => i.kind === 'expense').map((i) => i.category_id));
  const current = input.today.slice(0, 7);
  const earliest = `${shiftMonth(current, -3)}-01`;
  const billPayments = new Set(input.bills.map((b) => b.paid_transaction_id).filter((id) => id !== null));
  const past = input.transactions.filter((t) => t.date >= earliest && t.date < `${current}-01`);
  // With no finished month to go on, this month so far is used.
  const history = past.length ? past : input.transactions.filter((t) => t.date >= `${current}-01` && t.date <= input.today);
  const months = new Set(history.map((t) => t.date.slice(0, 7))).size;

  const spending = new Map<number, number>();
  for (const t of history) {
    if (t.type !== 'expense' || t.category_id === null || t.debt_id !== null || billPayments.has(t.id)) continue;
    spending.set(t.category_id, (spending.get(t.category_id) ?? 0) + t.amount);
  }
  const estimates = new Map<number, number>();
  for (const [id, total] of spending) estimates.set(id, total / months);
  for (const limit of limits) {
    if (!estimates.has(limit.category_id)) estimates.set(limit.category_id, limit.amount * periods.length);
  }
  for (const [categoryId, estimate] of estimates) {
    const amount = Math.round(estimate);
    if (amount <= 0 || planned.has(categoryId)) continue;
    suggestions.push({ kind: 'expense', name: '', category_id: categoryId, amount, pay_slot: null });
  }
  return suggestions;
}

/** The lines of an earlier month that this one does not have yet. */
export function itemsToCopy(from: PlanItem[], into: PlanItem[]): NewPlanItem[] {
  const key = (i: PlanItem) => `${i.kind}|${i.name.toLowerCase()}|${i.category_id}|${i.pay_slot}`;
  const have = new Set(into.map(key));
  return from.filter((item) => !have.has(key(item))).map(({ id: _id, ...item }) => item);
}

export interface PlanLimit {
  category_id: number;
  amount: number;
  /** The date a limit for this pay period is filed under. */
  date: string;
}

/**
 * The budget limits a plan comes to, for each pay period that has not ended.
 * Paying a bill counts against its category's limit, so a category with
 * planned spending gets its bills added in.
 */
export function planLimits(input: PlanInput): PlanLimit[] {
  const plan = buildPlan(input);
  const limits: PlanLimit[] = [];
  for (const { category_id } of plan.categories) {
    const amounts = plan.periods.map(() => 0);
    const place = (amount: number, slot: number | null) => {
      if (slot !== null && slot <= amounts.length) amounts[slot - 1] += amount;
      else split(amount, amounts.length).forEach((part, i) => { amounts[i] += part; });
    };
    for (const item of plan.items) {
      if (item.kind === 'expense' && item.category_id === category_id) place(item.amount, item.pay_slot);
    }
    for (const line of plan.lines) {
      if (!line.excluded && line.category_id === category_id) place(line.amount, line.slot);
    }
    plan.periods.forEach((period, i) => {
      if (period.end < input.today || amounts[i] <= 0) return;
      const index = periodIndex(period.start, input.paydays, input.paidOn);
      limits.push({ category_id, amount: round(amounts[i]), date: scheduledPayday(index, input.paydays) });
    });
  }
  return limits;
}
