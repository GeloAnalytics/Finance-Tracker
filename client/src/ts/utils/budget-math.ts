// Carry-over, reserved money and monthly dates for demo mode. A copy of
// server/src/services/budget-math.ts; budget-math.test.ts runs both on the same
// input, so a change to one that is not made to the other fails there.

export interface LimitRow {
  category_id: number;
  amount: number;
  month: number;
  year: number;
  rollover: boolean;
}

export interface SpentRow {
  category_id: number;
  month: number;
  year: number;
  total: number;
}

export interface CategoryState {
  category_id: number;
  /** This month's limit, 0 when none was set. */
  amount: number;
  /** Left over from earlier months. */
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
const monthIndex = (year: number, month: number) => year * 12 + month - 1;

export function categoryStates(limits: LimitRow[], spent: SpentRow[], month: number, year: number): CategoryState[] {
  const target = monthIndex(year, month);
  const byCategory = new Map<number, Map<number, LimitRow>>();
  for (const limit of limits) {
    const months = byCategory.get(limit.category_id) ?? new Map<number, LimitRow>();
    months.set(monthIndex(limit.year, limit.month), limit);
    byCategory.set(limit.category_id, months);
  }
  const spentIn = new Map(spent.map((s) => [`${s.category_id}:${monthIndex(s.year, s.month)}`, s.total]));

  const states: CategoryState[] = [];
  for (const [categoryId, months] of byCategory) {
    let carried = 0;
    let rollover = false;
    for (let i = Math.min(...months.keys()); i <= target; i++) {
      const limit = months.get(i);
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

export function monthEnd(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return `${date.slice(0, 7)}-${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;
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
