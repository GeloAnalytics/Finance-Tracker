// What the Budget page shows ahead of spending: for each pay period of a month,
// what is coming in, the bills and debts due, and what the category limits
// leave over. No database access.
// Demo mode has a generated copy in client/src/ts/utils/planner.ts; a client
// test runs both on the same input.

import { isJoined, nextMonthlyDate, periodIndex, periodNumber, scheduledPayday } from './budget-math';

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
  /** The whole amount, when only a share of it falls in the period on show. */
  whole?: number;
}

/** Something kept for one month; the month being planned when it does not say. */
type ForMonth<T> = T & { month?: string };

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
  type: 'income' | 'expense' | 'borrowed' | 'lent' | 'repaid';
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
  /** Paydays that carry on the period before them instead of starting one. */
  joined?: string[];
  /** For every month in `planMonths`. */
  items: ForMonth<PlanItem>[];
  bills: PlanBill[];
  debts: PlanDebt[];
  /** The category debt payments are filed under, so its limit covers them. */
  debtCategory: number | null;
  excluded: ForMonth<Exclusion>[];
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
  /** Already paid towards a debt's minimum this month. */
  paid?: number;
  category_id: number | null;
  status: 'paid' | 'due' | 'overdue';
  excluded: boolean;
  /** The period it falls in; null is shared between them. */
  slot: number | null;
  /** The month it is planned under. */
  month: string;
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
  /** The part of that which is salary. */
  salary: number;
  /** Salary not in yet, going by last time, when nothing says otherwise. */
  estimated: number;
  bills: number;
  /** The category limits, less the bills that fall inside them. */
  everyday: number;
  left: number;
}

export interface Plan {
  month: string;
  /** The months the period on show draws on: two when it joins one's last with the next's first. */
  months: string[];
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
export function monthOf(date: string, paydays: number[], paidOn: string[] = [], joined: string[] = []): string {
  if (!paydays.length) return date.slice(0, 7);
  // A joined period is planned under the month of its first half.
  const { start, end } = periodNumber(periodIndex(date, paydays, paidOn, joined), paydays, paidOn);
  return middleMonth(start, end);
}

/** The months whose expected income and left-out bills a month's plan needs. */
export const planMonths = (month: string, joined: string[] = []): string[] =>
  (joined.length ? [shiftMonth(month, -1), month, shiftMonth(month, 1)] : [month]);

/** The days a month's plan covers: the month itself, or its pay periods before any are joined. */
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

type FoundLine = Omit<PlanLine, 'excluded' | 'slot' | 'month'> & { slot?: number };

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
      input.transactions.filter((t) => t.type === 'expense' && t.debt_id === debt.id && t.date >= from && t.date <= to),
      (t) => t.amount,
    );
    // A debt paid off within the month still belongs to it.
    const open = debt.is_active && debt.current_balance > 0;
    if (!open && !paid) continue;
    const amount = round(Math.min(debt.minimum_payment, debt.current_balance + paid));
    if (amount <= 0) continue;
    const date = debt.due_date ? dayInRange(debt.due_date, from, to) : null;
    lines.push({
      source: 'debt', ref_id: debt.id, kind: 'debt', name: debt.name, date, amount, paid, category_id: input.debtCategory,
      status: paid >= amount ? 'paid' : date && date < input.today ? 'overdue' : 'due',
    });
  }
  return lines;
}

/** One pay period of one month, on its own or as half of a joined pair. */
interface Part {
  index: number;
  month: string;
  slot: number;
  count: number;
}

interface Span extends PlanPeriod {
  parts: Part[];
}

/**
 * The salary still to expect in each period, going by last time. Periods are
 * told apart by which of the month's paydays opens them.
 */
function expectedSalaries(input: PlanInput, spans: Span[]): number[] {
  const { paydays, paidOn, today, joined = [] } = input;
  const total = (list: { amount: number }[]) => sum(list, (t) => t.amount);
  const salaries = input.transactions.filter((t) => t.type === 'income' && t.is_salary)
    .map((t) => ({ amount: t.amount, date: t.date, index: periodIndex(t.date, paydays, paidOn), lone: false }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const here = periodIndex(today, paydays, paidOn);
  const within = (index: number) => salaries.filter((t) => t.index === index);

  if (paydays.length > 1) {
    // Two salaries that arrive together in a joined period are one for each
    // half. A lone one may stand for both, so it is a last resort to go by.
    const pairs = new Map<number, typeof salaries>();
    for (const t of salaries) {
      const first = isJoined(t.index, paydays, joined) ? t.index - 1 : t.index;
      if (isJoined(first + 1, paydays, joined)) pairs.set(first, [...(pairs.get(first) ?? []), t]);
    }
    for (const [first, pair] of pairs) {
      pair.forEach((t, i) => {
        t.index = i ? first + 1 : first;
        t.lone = pair.length === 1;
      });
    }
    const past = salaries.filter((t) => t.date <= today);
    const lastTime = (index: number, before = Infinity) => {
      const same = past.filter((t) => (t.index - index) % paydays.length === 0 && t.index < before);
      const sure = same.filter((t) => !t.lone);
      const known = sure.length ? sure : same;
      const latest = Math.max(...known.map((t) => t.index));
      // Salary paid in two parts within one period is added together.
      return total(known.filter((t) => t.index === latest));
    };
    return spans.map(({ parts }) => {
      const [first, second] = parts.map((p) => p.index);
      if (second === undefined) return first < here || within(first).length ? 0 : lastTime(first);
      const arrived = [...within(first), ...within(second)];
      const later = lastTime(second, first);
      if (!arrived.length) return round(lastTime(first, first) + later);
      if (arrived.length > 1 || today > scheduledPayday(second, paydays)) return 0;
      // One entry may hold both salaries, so a small difference is not a missing one.
      const rest = round(lastTime(first, first) + later - total(arrived));
      return rest >= later / 2 ? Math.max(rest, 0) : 0;
    });
  }

  // One period a month can still hold two salaries. With only some of them in,
  // the rest are expected until the day they came last month has passed.
  const current = within(here);
  const before = within(Math.max(...salaries.filter((t) => t.index < here).map((t) => t.index)));
  const rest = !current.length ? before
    : before.slice(current.length).filter((t) =>
      t.index === here - 1 && nextMonthlyDate(t.date, Number(t.date.slice(8, 10))) >= today);
  return spans.map(({ parts: [{ index }] }) => {
    if (index < here) return 0;
    return total(index === here ? rest : [...current, ...rest].slice(within(index).length));
  });
}

const isSalaryLine = (item: PlanItem) => /salary/i.test(item.name);

/** One month as it is before any of its periods are joined. */
function planMonth(input: PlanInput, month: string) {
  const { from, to, periods } = planRange(month, input.paydays, input.paidOn);
  const slotOf = (date: string) => periods.find((p) => date >= p.start && date <= p.end)?.slot;
  const bills = billLines(input, from, to, slotOf(input.today));
  const own = <T extends { month?: string }>(rows: T[]) => rows.filter((row) => (row.month ?? input.month) === month);
  const excluded = new Set(own(input.excluded).map((e) => `${e.source}:${e.ref_id}`));
  return {
    periods,
    undated: bills.undated,
    items: own(input.items).map(({ id, name, amount, pay_slot }): PlanItem => ({ id, name, amount, pay_slot })),
    lines: [...bills.lines, ...debtLines(input, from, to)].map((line): PlanLine => ({
      ...line,
      excluded: excluded.has(`${line.source}:${line.ref_id}`),
      slot: line.slot ?? (line.date === null ? null : slotOf(line.date) ?? null),
      month,
    })),
  };
}

export function buildPlan(input: PlanInput): Plan {
  const { paydays, paidOn, joined = [] } = input;
  const months = new Map<string, ReturnType<typeof planMonth>>();
  const planOf = (month: string) => {
    if (!months.has(month)) months.set(month, planMonth(input, month));
    return months.get(month)!;
  };
  const partAt = (index: number): Part => {
    const { start, end } = periodNumber(index, paydays, paidOn);
    const month = paydays.length ? middleMonth(start, end) : start.slice(0, 7);
    const { periods } = planOf(month);
    return { index, month, slot: periods.find((p) => p.start === start)?.slot ?? 1, count: periods.length };
  };

  // The month's periods, with a joined pair as one even where half of it
  // belongs to the month before or after.
  const own = planOf(input.month);
  const spans: Span[] = [];
  for (const period of own.periods) {
    const index = periodIndex(period.start, paydays, paidOn);
    const first = isJoined(index, paydays, joined) ? index - 1 : index;
    if (spans.some((s) => s.parts[0].index === first)) continue;
    const parts = [partAt(first), ...(isJoined(first + 1, paydays, joined) ? [partAt(first + 1)] : [])];
    spans.push({
      slot: spans.length + 1,
      start: periodNumber(first, paydays, paidOn).start,
      end: periodNumber(parts[parts.length - 1].index, paydays, paidOn).end,
      parts,
    });
  }

  /** The lines that fall in a span, each with the share of it that does. */
  const linesIn = ({ parts }: Span) => {
    const seen = new Set<string>();
    return parts.flatMap((part) => planOf(part.month).lines.flatMap((line) => {
      const share = shareFor(line.amount, line.slot, part.slot, part.count);
      // An overdue bill from the first half is listed again under the second.
      const key = `${line.source}:${line.ref_id}:${line.date}`;
      if (share <= 0 || (line.date !== null && line.month !== parts[0].month && seen.has(key))) return [];
      seen.add(key);
      return [{ line, share }];
    }));
  };
  const itemsIn = ({ parts }: Span) => parts.flatMap((part) => planOf(part.month).items
    .map((item) => ({ item, share: shareFor(item.amount, item.pay_slot, part.slot, part.count) })));

  const salaries = expectedSalaries(input, spans);
  const totals = spans.map((span, i): PlanPeriodTotals => {
    const { slot, start, end } = span;
    const within = (date: string) => date >= start && date <= end;
    const income = input.transactions.filter((t) => t.type === 'income' && within(t.date));
    const received = sum(income, (t) => t.amount);
    const salaryIn = sum(income.filter((t) => t.is_salary), (t) => t.amount);
    const items = itemsIn(span);
    const salaryTyped = sum(items.filter(({ item }) => isSalaryLine(item)), ({ share }) => share);
    const otherTyped = sum(items.filter(({ item }) => !isSalaryLine(item)), ({ share }) => share);
    const over = end < input.today;
    const estimated = !over && !salaryTyped ? salaries[i] : 0;
    // A period that is over had what it had. Otherwise each part counts what is
    // expected until more than that has come in.
    const coming = over ? received
      : round(Math.max(salaryTyped, salaryIn) + estimated + Math.max(otherTyped, received - salaryIn));

    const byCategory = new Map<number | null, number>();
    for (const { line, share } of linesIn(span)) {
      if (!line.excluded) byCategory.set(line.category_id, (byCategory.get(line.category_id) ?? 0) + share);
    }
    const due = sum([...byCategory.values()], (amount) => amount);
    // One limit a category per period; a later one replaces an earlier.
    const limits = new Map<number, number>();
    for (const limit of [...input.limits].sort((a, b) => a.date.localeCompare(b.date))) {
      if (within(limit.date)) limits.set(limit.category_id, limit.amount);
    }
    const everyday = sum([...limits], ([category, amount]) => Math.max(amount - (byCategory.get(category) ?? 0), 0));

    return {
      slot, start, end, income: coming, received, salary: salaryIn, estimated, bills: due, everyday,
      left: round(coming - due - everyday),
    };
  });

  const shown = spans.find((s) => input.date >= s.start && input.date <= s.end) ?? spans[0];
  const [first, second] = shown.parts;
  const crossing = second !== undefined && second.month !== first.month;
  let { items, lines } = own;
  if (crossing) {
    // The first half's month as it is, and the second half's share of the next.
    const present = linesIn(shown).filter(({ line }) => line.month === second.month);
    const again = new Set(present.map(({ line }) => `${line.source}:${line.ref_id}:${line.date}`));
    lines = [
      ...planOf(first.month).lines.filter((l) => l.date === null || !again.has(`${l.source}:${l.ref_id}:${l.date}`)),
      ...present.map(({ line, share }) => ({ ...line, amount: share, slot: shown.slot })),
    ];
    items = [
      ...planOf(first.month).items,
      ...itemsIn({ ...shown, parts: [second] }).filter(({ share }) => share > 0).map(({ item, share }) => ({
        ...item, amount: share, pay_slot: shown.slot, ...(share === item.amount ? {} : { whole: item.amount }),
      })),
    ];
  } else if (spans.length < own.periods.length) {
    // Both halves are this month's, so everything in it falls in the one period.
    lines = lines.map((line) => ({ ...line, slot: 1 }));
  }

  return {
    month: input.month,
    months: crossing ? [first.month, second.month] : [input.month],
    slot: shown.slot,
    paydays,
    periods: totals,
    items,
    lines: [...lines].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name)),
    undated: own.undated,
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
  // A joined period takes two shares of the month.
  const scheduled = periodIndex(period.start, input.paydays, input.paidOn);
  const shares = isJoined(scheduled + 1, input.paydays, input.joined ?? []) ? 2 : 1;
  const count = Math.max(input.paydays.length, 1);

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
  const date = scheduledPayday(scheduled, input.paydays);
  const limits: PlanLimit[] = [];
  for (const [category_id, total] of spending) {
    if (limited.has(category_id)) continue;
    const bills = sum(
      plan.lines.filter((l) => !l.excluded && l.category_id === category_id),
      (l) => shareFor(l.amount, l.slot, period.slot, plan.periods.length),
    );
    const amount = round(Math.round((total * shares) / months / count) + bills);
    if (amount > 0) limits.push({ category_id, amount, date });
  }
  return limits;
}
