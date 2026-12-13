// What the Budget page shows ahead of spending: for each pay period of a month,
// what is coming in, the bills and debts due, and what the category limits
// leave over. No database access.
// Demo mode has a generated copy in client/src/ts/utils/planner.ts; a client
// test runs both on the same input.

import { nextMonthlyDate, periodIndex, periodNumber, scheduledPayday } from './budget-math';

/**
 * Income expected but not yet recorded. A line named Salary stands for the
 * salary; any other comes on top of it.
 */
export interface PlanItem {
  id: number;
  name: string;
  amount: number;
  /** Which pay period of the month it belongs to; null splits it between them. */
  pay_slot: number | null;
}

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

export interface PlanLimit {
  category_id: number;
  amount: number;
  /** The date it is filed under. */
  date: string;
}

export interface Exclusion {
  source: 'bill' | 'debt';
  ref_id: number;
}

export interface PlanInput {
  /** YYYY-MM: the month whose pay periods are planned. */
  month: string;
  /** Any day in the period being looked at. */
  date: string;
  today: string;
  paydays: number[];
  paidOn: string[];
  items: PlanItem[];
  bills: PlanBill[];
  debts: PlanDebt[];
  /** The category debt payments are filed under, so its limit covers them. */
  debtCategory: number | null;
  excluded: Exclusion[];
  transactions: PlanTransaction[];
  limits: PlanLimit[];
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
  excluded: boolean;
  /** The period it falls in; null is shared between them. */
  slot: number | null;
}

export interface PlanPeriod {
  slot: number;
  start: string;
  end: string;
}

export interface PlanPeriodTotals extends PlanPeriod {
  /** What this period's plan has to work with. */
  income: number;
  /** Income recorded in it so far. */
  received: number;
  /** Expected from the last salary of this payday, when nothing says otherwise. */
  estimated: number;
  bills: number;
  /** The category limits, less the bills that fall inside them. */
  everyday: number;
  left: number;
}

export interface Plan {
  month: string;
  /** The period being looked at. */
  slot: number;
  paydays: number[];
  periods: PlanPeriodTotals[];
  items: PlanItem[];
  lines: PlanLine[];
  /** Pending bills with no due date, which belong to no period. */
  undated: number;
}

const round = (value: number) => Math.round(value * 100) / 100;
const sum = <T>(rows: T[], of: (row: T) => number) => round(rows.reduce((total, row) => total + of(row), 0));
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const isoDay = (number: number) => new Date(number * 86_400_000).toISOString().slice(0, 10);
const middleMonth = (start: string, end: string) => isoDay(Math.floor((dayNumber(start) + dayNumber(end)) / 2)).slice(0, 7);

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

const lastDay = (month: string) => {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
};

/**
 * The month that the period holding `date` is planned under: the one its middle
 * falls in, so with paydays on the 15th and 30th the period from 30 December
 * belongs to January.
 */
export function monthOf(date: string, paydays: number[], paidOn: string[] = []): string {
  if (!paydays.length) return date.slice(0, 7);
  const { start, end } = periodNumber(periodIndex(date, paydays, paidOn), paydays, paidOn);
  return middleMonth(start, end);
}

/** The days a month's plan covers: the month itself, or its pay periods. */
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
    if (middleMonth(start, end) === month) periods.push({ slot: periods.length + 1, start, end });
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

/** What falls to period number `slot` of `count`: all of it, a share, or none. */
export function shareFor(amount: number, at: number | null, slot: number, count: number): number {
  if (at !== null && at <= count) return at === slot ? amount : 0;
  return split(amount, count)[slot - 1];
}

type FoundLine = Omit<PlanLine, 'excluded' | 'slot'> & { slot?: number };

function billLines(input: PlanInput, from: string, to: string, currentSlot: number | undefined) {
  const lines: FoundLine[] = [];
  let undated = 0;

  for (const bill of input.bills) {
    const pending = bill.status === 'pending';
    if (!bill.due_date) {
      if (pending) undated++;
      continue;
    }
    const line = (date: string, upcoming: boolean, slot?: number) => lines.push({
      source: 'bill', ref_id: bill.id, kind: bill.item_type, name: bill.name, date, amount: bill.amount,
      category_id: bill.category_id, slot,
      status: !pending && !upcoming ? 'paid' : date < input.today ? 'overdue' : 'due',
    });

    if (bill.due_date >= from && bill.due_date <= to) line(bill.due_date, false);
    // An overdue bill has to come out of the money there is now.
    else if (pending && currentSlot && bill.due_date < from && bill.due_date < input.today) {
      line(bill.due_date, false, currentSlot);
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
  return { lines, undated };
}

function debtLines(input: PlanInput, from: string, to: string) {
  const lines: FoundLine[] = [];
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
      source: 'debt', ref_id: debt.id, kind: 'debt', name: debt.name, date, amount, category_id: input.debtCategory,
      status: paid >= amount ? 'paid' : date && date < input.today ? 'overdue' : 'due',
    });
  }
  return lines;
}

/**
 * The salary each payday brought last time, by period slot. Periods are told
 * apart by which of the month's paydays opens them.
 */
function lastSalaries(input: PlanInput, periods: PlanPeriod[]): number[] {
  const { paydays, paidOn } = input;
  const salaries = input.transactions.filter((t) => t.type === 'income' && t.is_salary && t.date <= input.today);
  if (!paydays.length) {
    const month = salaries.map((t) => t.date.slice(0, 7)).sort().pop();
    return [month ? sum(salaries.filter((t) => t.date.startsWith(month)), (t) => t.amount) : 0];
  }
  const dated = salaries.map((t) => ({ amount: t.amount, index: periodIndex(t.date, paydays, paidOn) }));
  return periods.map((period) => {
    const payday = periodIndex(period.start, paydays, paidOn) % paydays.length;
    const same = dated.filter((t) => t.index % paydays.length === payday);
    const latest = Math.max(...same.map((t) => t.index));
    // Salary paid in two parts within one period is added together.
    return sum(same.filter((t) => t.index === latest), (t) => t.amount);
  });
}

const isSalaryLine = (item: PlanItem) => /salary/i.test(item.name);

export function buildPlan(input: PlanInput): Plan {
  const { from, to, periods } = planRange(input.month, input.paydays, input.paidOn);
  const within = (date: string, p: PlanPeriod) => date >= p.start && date <= p.end;
  const bills = billLines(input, from, to, periods.find((p) => within(input.today, p))?.slot);
  const excluded = new Set(input.excluded.map((e) => `${e.source}:${e.ref_id}`));
  const lines: PlanLine[] = [...bills.lines, ...debtLines(input, from, to)]
    .map((line) => ({
      ...line,
      excluded: excluded.has(`${line.source}:${line.ref_id}`),
      slot: line.slot ?? periods.find((p) => line.date !== null && within(line.date, p))?.slot ?? null,
    }))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name));

  const salaries = lastSalaries(input, periods);
  const totals = periods.map((period, i): PlanPeriodTotals => {
    const share = (amount: number, at: number | null) => shareFor(amount, at, period.slot, periods.length);
    const income = input.transactions.filter((t) => t.type === 'income' && within(t.date, period));
    const received = sum(income, (t) => t.amount);
    const salaryIn = sum(income.filter((t) => t.is_salary), (t) => t.amount);
    const salaryTyped = sum(input.items.filter(isSalaryLine), (item) => share(item.amount, item.pay_slot));
    const otherTyped = sum(input.items.filter((i) => !isSalaryLine(i)), (item) => share(item.amount, item.pay_slot));
    const over = period.end < input.today;
    const estimated = !over && !salaryTyped && !salaryIn ? salaries[i] : 0;
    // A period that is over had what it had. Otherwise each part counts what is
    // expected until more than that has come in.
    const coming = over ? received
      : round(Math.max(salaryTyped, salaryIn) + estimated + Math.max(otherTyped, received - salaryIn));

    const byCategory = new Map<number | null, number>();
    for (const line of lines) {
      if (!line.excluded) byCategory.set(line.category_id, (byCategory.get(line.category_id) ?? 0) + share(line.amount, line.slot));
    }
    const due = sum([...byCategory.values()], (amount) => amount);
    // One limit a category per period; a later one replaces an earlier.
    const limits = new Map<number, number>();
    for (const limit of [...input.limits].sort((a, b) => a.date.localeCompare(b.date))) {
      if (within(limit.date, period)) limits.set(limit.category_id, limit.amount);
    }
    const everyday = sum([...limits], ([category, amount]) => Math.max(amount - (byCategory.get(category) ?? 0), 0));

    return { ...period, income: coming, received, estimated, bills: due, everyday, left: round(coming - due - everyday) };
  });

  return {
    month: input.month,
    slot: periods.find((p) => within(input.date, p))?.slot ?? 1,
    paydays: input.paydays,
    periods: totals,
    items: input.items,
    lines,
    undated: bills.undated,
  };
}

/**
 * Limits for the period being looked at, from what each category usually takes
 * in a month outside bills and debts, plus the bills due in it (paying one
 * counts against its category's limit). Categories that already have a limit
 * are left as they are.
 */
export function usualLimits(input: PlanInput): PlanLimit[] {
  const plan = buildPlan(input);
  const period = plan.periods[plan.slot - 1];
  const count = plan.periods.length;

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

  const limited = new Set(input.limits.filter((l) => l.date >= period.start && l.date <= period.end).map((l) => l.category_id));
  const date = scheduledPayday(periodIndex(period.start, input.paydays, input.paidOn), input.paydays);
  const limits: PlanLimit[] = [];
  for (const [category_id, total] of spending) {
    if (limited.has(category_id)) continue;
    const bills = sum(
      plan.lines.filter((l) => !l.excluded && l.category_id === category_id),
      (l) => shareFor(l.amount, l.slot, period.slot, count),
    );
    const amount = round(Math.round(total / months / count) + bills);
    if (amount > 0) limits.push({ category_id, amount, date });
  }
  return limits;
}
