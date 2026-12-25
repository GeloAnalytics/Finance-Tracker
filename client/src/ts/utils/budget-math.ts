// Carry-over, reserved money and monthly dates for demo mode. A copy of
// server/src/services/budget-math.ts; budget-math.test.ts runs both on the same
// input, so a change to one that is not made to the other fails there.

// A period runs from one payday to the day before the next. With no paydays
// set, periods are calendar months, which is one payday on the 1st.
//
// Pay often arrives before a payday that falls on a weekend or holiday, so a
// period starts on the day the salary was recorded when that was up to
// EARLY_DAYS ahead. With none recorded, a weekend payday is expected on the
// Friday. `paidOn` is the dates salary was recorded.
//
// Two pay periods in a row can be joined into one, for pay that has to last
// through both. `joined` is the scheduled paydays that no longer start a period
// of their own. Such a period keeps its number but holds no days, so counting
// periods by number still works: the joined pair counts as two.

export interface Period {
  start: string;
  end: string;
}

export const EARLY_DAYS = 5;

const payDays = (paydays: number[]) => (paydays.length ? [...paydays].sort((a, b) => a - b) : [1]);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const daysBefore = (date: string, days: number) => {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days);
  return isoDate(day);
};

/**
 * The payday of period number `index` as the schedule has it, which always
 * falls inside that period. Periods are numbered through every month, so the
 * ones either side are index - 1 and index + 1. A payday past the end of a
 * short month falls on its last day.
 */
export function scheduledPayday(index: number, paydays: number[]): string {
  const days = payDays(paydays);
  const months = Math.floor(index / days.length);
  const year = Math.floor(months / 12);
  const month = months - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return isoDate(new Date(Date.UTC(year, month, Math.min(days[index - months * days.length], last))));
}

/** Whether period number `index` is part of the one before it. */
export const isJoined = (index: number, paydays: number[], joined: string[]): boolean =>
  paydays.length > 1 && joined.includes(scheduledPayday(index, paydays));

/** The first day of period number `index`. */
export function periodStart(index: number, paydays: number[], paidOn: string[] = [], joined: string[] = []): string {
  if (isJoined(index, paydays, joined)) return periodStart(index + 1, paydays, paidOn, joined);
  const scheduled = scheduledPayday(index, paydays);
  if (!paydays.length) return scheduled;
  const previous = scheduledPayday(index - 1, paydays);
  const earliest = daysBefore(scheduled, EARLY_DAYS);
  const paid = paidOn.filter((day) => day >= earliest && day <= scheduled && day > previous).sort().pop();
  if (paid) return paid;
  const weekday = new Date(`${scheduled}T00:00:00Z`).getUTCDay();
  const expected = daysBefore(scheduled, weekday === 6 ? 1 : weekday === 0 ? 2 : 0);
  return expected > previous ? expected : scheduled;
}

/** The number of the period that `date` (YYYY-MM-DD) falls in. */
export function periodIndex(date: string, paydays: number[], paidOn: string[] = [], joined: string[] = []): number {
  const [year, month] = date.split('-').map(Number);
  const perMonth = payDays(paydays).length;
  // Early pay can start next month's first period at the end of this month.
  let index = (year * 12 + month + 1) * perMonth - 1;
  while (periodStart(index, paydays, paidOn, joined) > date) index--;
  return index;
}

export function periodNumber(index: number, paydays: number[], paidOn: string[] = [], joined: string[] = []): Period {
  return {
    start: periodStart(index, paydays, paidOn, joined),
    end: daysBefore(periodStart(index + 1, paydays, paidOn, joined), 1),
  };
}

export const periodAt = (date: string, paydays: number[], paidOn: string[] = [], joined: string[] = []): Period =>
  periodNumber(periodIndex(date, paydays, paidOn, joined), paydays, paidOn, joined);

export interface JoinChoice {
  /** Whether the period already includes the one after it. */
  joined: boolean;
  /** The scheduled payday that would stop, or has stopped, starting a period. */
  payday: string;
  /** The pay period after it, as it is on its own. */
  next: Period;
}

/**
 * Whether the pay period around `date` is joined with the next one, or could
 * be. Null when it cannot: only two paydays a month make periods to join, and
 * one that is already part of a pair is not joined again.
 */
export function joinChoice(date: string, paydays: number[], paidOn: string[], joined: string[]): JoinChoice | null {
  if (paydays.length < 2) return null;
  const after = periodIndex(date, paydays, paidOn, joined) + 1;
  const already = isJoined(after, paydays, joined);
  if (!already && isJoined(after + 1, paydays, joined)) return null;
  return { joined: already, payday: scheduledPayday(after, paydays), next: periodNumber(after, paydays, paidOn) };
}

export interface LimitRow {
  category_id: number;
  amount: number;
  rollover: boolean;
  period: number;
}

export interface SpentRow {
  category_id: number;
  period: number;
  total: number;
}

export interface CategoryState {
  category_id: number;
  /** This period's limit, 0 when none was set. */
  amount: number;
  /** Left over from earlier periods. */
  carried: number;
  spent: number;
  rollover: boolean;
  has_limit: boolean;
  /** What is still unspent of the limit and the carried money. */
  remaining: number;
}

export interface Reserved {
  budgets: number;
  bills: number;
  set_aside: number;
  total: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Each category's position in one period. A limit that carries over passes what
 * it did not spend to the next period, until a later limit turns that off.
 * Categories with neither a limit nor carried money are left out. Should a
 * period hold two limits for a category, the one listed last counts.
 */
export function categoryStates(limits: LimitRow[], spent: SpentRow[], target: number): CategoryState[] {
  const byCategory = new Map<number, Map<number, LimitRow>>();
  for (const limit of limits) {
    const periods = byCategory.get(limit.category_id) ?? new Map<number, LimitRow>();
    periods.set(limit.period, limit);
    byCategory.set(limit.category_id, periods);
  }
  const spentIn = new Map<string, number>();
  for (const row of spent) {
    const key = `${row.category_id}:${row.period}`;
    spentIn.set(key, round((spentIn.get(key) ?? 0) + row.total));
  }

  const states: CategoryState[] = [];
  for (const [categoryId, periods] of byCategory) {
    let carried = 0;
    let rollover = false;
    for (let i = Math.min(...periods.keys()); i <= target; i++) {
      const limit = periods.get(i);
      if (limit) rollover = limit.rollover;
      const amount = limit?.amount ?? 0;
      const used = spentIn.get(`${categoryId}:${i}`) ?? 0;
      const remaining = round(Math.max(amount + carried - used, 0));
      if (i === target && (limit || carried > 0)) {
        states.push({ category_id: categoryId, amount, carried, spent: used, rollover, has_limit: !!limit, remaining });
      }
      carried = rollover ? remaining : 0;
    }
  }
  return states;
}

export function reservedTotals(
  states: CategoryState[],
  dueBills: { category_id: number | null; amount: number }[],
  setAside: number,
): Reserved {
  const covered = new Map(states.map((s) => [s.category_id, s.remaining]));
  let bills = 0;
  for (const bill of dueBills) {
    const left = bill.category_id === null ? 0 : covered.get(bill.category_id) ?? 0;
    const fromLimit = Math.min(left, bill.amount);
    if (bill.category_id !== null) covered.set(bill.category_id, left - fromLimit);
    bills += bill.amount - fromLimit;
  }
  const budgets = round(states.reduce((sum, s) => sum + s.remaining, 0));
  bills = round(bills);
  return { budgets, bills, set_aside: round(setAside), total: round(budgets + bills + setAside) };
}

export function nextMonthlyDate(date: string, day: number): string {
  const [year, month] = date.split('-').map(Number);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const last = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/**
 * The date a debt's next payment falls on: this month's due day, or next
 * month's once this month's payment is recorded.
 */
export function debtDueDate(dueDay: number, paidThisMonth: boolean, today: string): string {
  const [year, month] = today.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const thisMonth = `${today.slice(0, 7)}-${String(Math.min(dueDay, last)).padStart(2, '0')}`;
  return paidThisMonth ? nextMonthlyDate(thisMonth, dueDay) : thisMonth;
}
