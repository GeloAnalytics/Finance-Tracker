// Reads what the planner needs from the database.
import pool from '../db/connection';
import { loadSchedule, LIMIT_DATE, PaySchedule } from './reserved';
import { monthOf, planMonths, planRange, shiftMonth, PlanInput } from './planner';
import { visibleCategories } from './categories';

const money = (value: unknown) => Number(value ?? 0);

/** What each date's plan is built from: the month holding its pay period. */
export async function loadPlanInputs(
  userId: number, dates: string[], today: string, schedule?: PaySchedule,
): Promise<PlanInput[]> {
  const { paydays, paidOn, joined } = schedule ?? await loadSchedule(userId);
  const months = dates.map((date) => monthOf(date, paydays, paidOn, joined));
  const needed = [...new Set(months.flatMap((month) => planMonths(month, joined)))];
  const ranges = needed.map((month) => planRange(month, paydays, paidOn));
  const from = ranges.map((r) => r.from).sort()[0];
  const to = ranges.map((r) => r.to).sort().pop();
  // Far enough back for the usual monthly spending and the last salary.
  const recent = `${shiftMonth(today.slice(0, 7), -4)}-01`;
  const [items, bills, debts, excluded, transactions, limits, debtCategory] = await Promise.all([
    pool.query(
      `SELECT id, name, amount, pay_slot, month FROM plan_items
        WHERE user_id = $1 AND month = ANY($2) AND kind = 'income' ORDER BY id`,
      [userId, needed]
    ),
    pool.query(
      `SELECT id, item_type, name, amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, category_id, status,
              repeat_monthly, repeat_day, repeat_left, paid_transaction_id
         FROM bills_and_items WHERE user_id = $1`,
      [userId]
    ),
    pool.query('SELECT id, name, current_balance, minimum_payment, due_date, is_active FROM debts WHERE user_id = $1', [userId]),
    pool.query('SELECT source, ref_id, month FROM plan_exclusions WHERE user_id = $1 AND month = ANY($2)', [userId, needed]),
    pool.query(
      `SELECT t.id, t.type, t.amount, t.category_id, TO_CHAR(t.date, 'YYYY-MM-DD') AS date, t.debt_id,
              COALESCE(LOWER(c.name) = 'salary', FALSE) AS is_salary
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.user_id = $1 AND t.date >= $2::date
          -- Money back out of savings is not income.
          AND (t.type <> 'income' OR c.budget_group IS DISTINCT FROM 'savings')`,
      [userId, from < recent ? from : recent]
    ),
    pool.query(
      `SELECT category_id, amount, TO_CHAR(${LIMIT_DATE}, 'YYYY-MM-DD') AS date FROM budgets
        WHERE user_id = $1 AND ${LIMIT_DATE} BETWEEN $2::date AND $3::date`,
      [userId, from, to]
    ),
    // The one paying a debt files under: see categoryForGroup.
    pool.query(
      `SELECT id FROM categories WHERE ${visibleCategories('$1')} AND budget_group = 'debt_payments'
        ORDER BY (name = 'Debt Payment') DESC, id LIMIT 1`,
      [userId]
    ),
  ]);
  const shared = {
    today,
    paydays,
    paidOn,
    joined,
    bills: bills.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    debts: debts.rows.map((row: any) => ({
      ...row, current_balance: money(row.current_balance), minimum_payment: money(row.minimum_payment),
    })),
    debtCategory: debtCategory.rows[0]?.id ?? null,
    transactions: transactions.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    items: items.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    excluded: excluded.rows,
    limits: limits.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
  };
  return dates.map((date, i) => ({
    ...shared,
    month: months[i],
    date,
  }));
}
