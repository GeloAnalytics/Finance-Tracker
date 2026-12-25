// The Overview's two views of the same records: how the current period is going,
// and where things stand over about three months. No database access; demo mode
// has a copy in client/src/ts/utils/insights.ts that a client test compares.
import { categoryStates, periodIndex, periodStart, EARLY_DAYS, LimitRow } from './budget-math';
import { calculateHealth, HealthResult } from './health';

/** Transactions, one row each or summed by day and category. */
export interface MoneyRow {
  date: string;
  type: 'income' | 'expense' | 'borrowed' | 'lent' | 'repaid';
  amount: number;
  category_id: number | null;
  name: string | null;
  icon: string | null;
  budget_group: string | null;
  /** Paid from money set aside by hand, so no limit is used. */
  from_reserve: boolean;
  /** Paid a recorded bill or debt, so not everyday spending. */
  committed: boolean;
}

export interface InsightInput {
  today: string;
  paydays: number[];
  paidOn: string[];
  /** Paydays that carry on the period before them instead of starting one. */
  joined?: string[];
  rows: MoneyRow[];
  /** Every budget limit, oldest first, with the day it was set for. */
  limits: { category_id: number; amount: number; rollover: boolean; date: string }[];
  /** Due dates of the unpaid bills. */
  bills: { due_date: string | null }[];
  debtPayments: number;
  totalDebt: number;
  /** Cash and savings together. */
  moneyKept: number;
  /** Lent to others and expected back. */
  owedToUser?: number;
}

export interface CategoryAmount {
  name: string;
  icon: string;
  amount: number;
}

export interface Insights {
  current: {
    /** Spending by this day of the last period; null without a full one. */
    previous_spending: number | null;
    /** Spending limits that were passed, furthest over first. */
    over_limit: (CategoryAmount & { limit: number })[];
    categories: (CategoryAmount & { previous: number | null })[];
  };
  overall: {
    /** Complete periods looked at; 0 means an estimate from the current one. */
    periods: number;
    from: string;
    to: string;
    monthly_income: number;
    monthly_spending: number;
    monthly_saved: number;
    monthly_borrowed: number;
    savings_rate: number | null;
    /** Usual spending a day besides recorded bills and debt payments. */
    everyday_a_day: number;
    net_worth: number;
    money_kept: number;
    months_covered: number | null;
    debt_share: number | null;
    /** Monthly spending in the stretch before, to show which way it is going. */
    earlier_monthly_spending: number | null;
    categories: CategoryAmount[];
  };
  /** Everything recorded: plain totals, not averages. */
  recorded: { since: string; borrowed: number; categories: CategoryAmount[] };
  health: HealthResult;
  /** The last six calendar months that have records. */
  months: { start: string; income: number; expenses: number; saved: number }[];
}

const round = (value: number) => Math.round(value * 100) / 100;
const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const addDay = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/**
 * Money under a savings category is set aside, or coming back; not spent or
 * earned. Borrowed money has to be paid back, so it is not earned either, and
 * money lent out and paid back is the user's own all along.
 */
function totals(rows: MoneyRow[]) {
  let income = 0, spending = 0, saved = 0, borrowed = 0;
  for (const row of rows) {
    if (row.budget_group === 'savings') saved += row.type === 'expense' ? row.amount : -row.amount;
    else if (row.type === 'income') income += row.amount;
    else if (row.type === 'borrowed') borrowed += row.amount;
    else if (row.type === 'expense') spending += row.amount;
  }
  return { income: round(income), spending: round(spending), saved: round(saved), borrowed: round(borrowed) };
}

/** Spending per category, largest first. */
function byCategory(rows: MoneyRow[]): (CategoryAmount & { id: number })[] {
  const found = new Map<number, CategoryAmount & { id: number }>();
  for (const row of rows) {
    if (row.type !== 'expense' || row.budget_group === 'savings' || row.category_id === null) continue;
    const entry = found.get(row.category_id)
      ?? { id: row.category_id, name: row.name ?? 'Category', icon: row.icon ?? '', amount: 0 };
    entry.amount = round(entry.amount + row.amount);
    found.set(row.category_id, entry);
  }
  return [...found.values()].sort((a, b) => b.amount - a.amount);
}

export function buildInsights(input: InsightInput): Insights {
  const { today, paydays, paidOn, rows, joined = [] } = input;
  const startOf = (index: number) => periodStart(index, paydays, paidOn, joined);
  const indexOf = (date: string) => periodIndex(date, paydays, paidOn, joined);
  // The second half of a joined pair, which holds no days of its own.
  const empty = (index: number) => startOf(index) === startOf(index + 1);
  const between = (from: string, until: string) => rows.filter((r) => r.date >= from && r.date < until);

  const index = indexOf(today);
  const start = startOf(index);
  const next = startOf(index + 1);
  const day = daysBetween(start, today) + 1;
  const firstRecord = rows.reduce((first, r) => (r.date < first ? r.date : first), today);

  // Limits and their spending, numbered by period.
  const limits: LimitRow[] = input.limits.map((l) => ({ ...l, period: indexOf(l.date) }));
  const spentRows = rows
    .filter((r) => r.type === 'expense' && !r.from_reserve && r.category_id !== null)
    .map((r) => ({ category_id: r.category_id!, total: r.amount, period: indexOf(r.date) }));

  // ── The current period ──────────────────────────────────────────
  const here = between(start, next);
  // Only compare with a previous period that the records cover from its start.
  const previousIndex = empty(index - 1) ? index - 2 : index - 1;
  const previousStart = startOf(previousIndex);
  // A joined period runs twice as long, so it is only compared with another.
  const alike = empty(index + 1) === empty(previousIndex + 1);
  const covered = alike && firstRecord <= previousStart;
  const samePoint = addDay(previousStart, day);
  const before = covered ? between(previousStart, samePoint < start ? samePoint : start) : [];
  const beforeByCategory = new Map(byCategory(before).map((c) => [c.id, c.amount]));
  const states = categoryStates(limits, spentRows, index);

  // Going past a limit on savings or debt payments is not a problem.
  const overLimit = states.flatMap((state) => {
    const limit = round(state.amount + state.carried);
    const row = rows.find((r) => r.category_id === state.category_id);
    if (!row || state.spent <= limit + 0.005 || ['savings', 'debt_payments'].includes(row.budget_group ?? '')) return [];
    return [{ name: row.name ?? 'Category', icon: row.icon ?? '', amount: round(state.spent - limit), limit }];
  }).sort((a, b) => b.amount - a.amount);

  const current: Insights['current'] = {
    previous_spending: covered ? totals(before).spending : null,
    over_limit: overLimit,
    categories: byCategory(here).slice(0, 10).map(({ id, ...c }) => ({
      ...c, previous: covered ? beforeByCategory.get(id) ?? 0 : null,
    })),
  };

  // ── About three months of complete periods ──────────────────────
  const perMonth = paydays.length || 1;
  const span = 3 * perMonth;
  const complete: number[] = [];
  const firstIndex = indexOf(firstRecord);
  const partial = firstRecord > addDay(startOf(firstIndex), EARLY_DAYS);
  for (let i = Math.max(index - span, firstIndex); i < index; i++) {
    // Records usually begin part-way through a period, without the pay that
    // funded it, so leading periods with no income are left out.
    if (complete.length || totals(between(startOf(i), startOf(i + 1))).income > 0) complete.push(i);
  }
  // Records that began well into the first period do not make it a whole one, so
  // it only counts until there is another to go by.
  if (partial && complete[0] === firstIndex) {
    const whole = complete.findIndex((i) => i !== firstIndex && !empty(i));
    if (whole > 0) complete.splice(0, whole);
  }
  const window = complete.length ? complete : [index];
  const from = startOf(window[0]);
  const until = startOf(window[window.length - 1] + 1);
  const months = window.length / perMonth;
  const stretch = between(from, until);
  const all = totals(stretch);
  const monthlyIncome = round(all.income / months);
  const monthlySpending = round(all.spending / months);
  // With no complete period yet, only the days so far count.
  const stretchDays = complete.length ? daysBetween(from, until) : day;
  const everyday = totals(stretch.filter((r) => !r.committed && r.budget_group !== 'debt_payments')).spending;

  const earlier: number[] = [];
  for (let i = Math.max(window[0] - span, partial ? firstIndex + 1 : firstIndex); i < window[0] && complete.length; i++) {
    if (earlier.length || totals(between(startOf(i), startOf(i + 1))).income > 0) earlier.push(i);
  }
  const earlierSpending = earlier.length
    ? round(totals(between(startOf(earlier[0]), from)).spending / (earlier.length / perMonth))
    : null;

  let limitsTotal = 0, limitsKept = 0;
  for (const i of window.filter((n) => !empty(n))) {
    for (const state of categoryStates(limits, spentRows, i)) {
      limitsTotal++;
      if (state.spent <= state.amount + state.carried + 0.005) limitsKept++;
    }
  }

  const overdueBills = input.bills.filter((b) => b.due_date && b.due_date < today).length;
  const health = calculateHealth({
    income: all.income,
    spending: all.spending,
    months,
    debtPayments: input.debtPayments,
    overdueBills,
    cushion: input.moneyKept,
    limitsTotal,
    limitsKept,
  });

  // ── Calendar months, for the long view ──────────────────────────
  const [year, month] = today.split('-').map(Number);
  const sixBack = new Date(Date.UTC(year, month - 6, 1)).toISOString().slice(0, 10);
  const byMonth = new Map<string, MoneyRow[]>();
  for (const row of rows) {
    if (row.date < sixBack) continue;
    const key = `${row.date.slice(0, 7)}-01`;
    byMonth.set(key, [...(byMonth.get(key) ?? []), row]);
  }

  return {
    current,
    overall: {
      periods: complete.length,
      from,
      to: addDay(until, -1),
      monthly_income: monthlyIncome,
      monthly_spending: monthlySpending,
      monthly_saved: round(all.saved / months),
      monthly_borrowed: round(all.borrowed / months),
      savings_rate: all.income > 0 ? (all.income - all.spending) / all.income : null,
      everyday_a_day: round(everyday / stretchDays),
      net_worth: round(input.moneyKept + (input.owedToUser ?? 0) - input.totalDebt),
      money_kept: round(input.moneyKept),
      months_covered: monthlySpending > 0 ? Math.max(input.moneyKept, 0) / monthlySpending : null,
      debt_share: monthlyIncome > 0 ? input.debtPayments / monthlyIncome : null,
      earlier_monthly_spending: earlierSpending,
      categories: byCategory(stretch).slice(0, 6).map(({ id: _id, ...c }) => ({ ...c, amount: round(c.amount / months) })),
    },
    recorded: {
      since: firstRecord,
      borrowed: totals(rows).borrowed,
      categories: byCategory(rows).slice(0, 6).map(({ id: _id, ...c }) => c),
    },
    health,
    months: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => {
      const t = totals(list);
      return { start: key, income: t.income, expenses: t.spending, saved: t.saved };
    }),
  };
}
