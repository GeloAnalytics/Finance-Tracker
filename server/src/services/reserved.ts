// Reads what budget-math needs from the database.
import pool from '../db/connection';
import { categoryStates, periodAt, periodIndex, reservedTotals, CategoryState, Reserved } from './budget-math';

/** The days of the month the account is paid on; none means calendar months. */
export async function loadPaydays(userId: number): Promise<number[]> {
  const result = await pool.query('SELECT pay_days FROM users WHERE id = $1', [userId]);
  return result.rows[0]?.pay_days ?? [];
}

/** A limit's place in time: the first day it was set for. */
export const LIMIT_DATE = 'make_date(year, month, start_day)';

export async function loadCategoryStates(userId: number, paydays: number[], date: string): Promise<CategoryState[]> {
  const { end } = periodAt(date, paydays);
  const limits = await pool.query(
    `SELECT category_id, amount, rollover, TO_CHAR(${LIMIT_DATE}, 'YYYY-MM-DD') AS date FROM budgets
      WHERE user_id = $1 AND ${LIMIT_DATE} <= $2::date
      ORDER BY ${LIMIT_DATE}`,
    [userId, end]
  );
  if (!limits.rows.length) return [];
  // Spending from money set aside by hand was never part of a limit.
  const spent = await pool.query(
    `SELECT category_id, TO_CHAR(date, 'YYYY-MM-DD') AS date, SUM(amount) AS total
       FROM transactions
      WHERE user_id = $1 AND type = 'expense' AND reserve_id IS NULL AND category_id IS NOT NULL
      GROUP BY 1, 2`,
    [userId]
  );
  return categoryStates(
    limits.rows.map((r: any) => ({
      category_id: r.category_id, amount: Number(r.amount), rollover: r.rollover, period: periodIndex(r.date, paydays),
    })),
    spent.rows.map((r: any) => ({
      category_id: r.category_id, total: Number(r.total), period: periodIndex(r.date, paydays),
    })),
    periodIndex(date, paydays),
  );
}

export async function loadReserved(userId: number, today: string, paydays: number[]): Promise<Reserved> {
  const states = await loadCategoryStates(userId, paydays, today);
  // A bill is only held back once its due date arrives; one without a date never is.
  const bills = await pool.query(
    `SELECT category_id, amount FROM bills_and_items
      WHERE user_id = $1 AND status = 'pending' AND item_type = 'bill' AND due_date <= $2::date`,
    [userId, today]
  );
  const setAside = await pool.query('SELECT COALESCE(SUM(amount), 0) AS total FROM reserves WHERE user_id = $1', [userId]);
  return reservedTotals(
    states,
    bills.rows.map((b: any) => ({ category_id: b.category_id, amount: Number(b.amount) })),
    Number(setAside.rows[0]?.total ?? 0),
  );
}
