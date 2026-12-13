// Reads what budget-math needs from the database.
import pool from '../db/connection';
import { monthYearOf } from '../utils/dates';
import { categoryStates, reservedTotals, CategoryState, Reserved } from './budget-math';

export async function loadCategoryStates(userId: number, month: number, year: number): Promise<CategoryState[]> {
  const limits = await pool.query(
    `SELECT category_id, amount, month, year, rollover FROM budgets
      WHERE user_id = $1 AND (year, month) <= ($3, $2)`,
    [userId, month, year]
  );
  if (!limits.rows.length) return [];
  // Spending from money set aside by hand was never part of a limit.
  const spent = await pool.query(
    `SELECT category_id, EXTRACT(MONTH FROM date)::int AS month, EXTRACT(YEAR FROM date)::int AS year, SUM(amount) AS total
       FROM transactions
      WHERE user_id = $1 AND type = 'expense' AND reserve_id IS NULL AND category_id IS NOT NULL
      GROUP BY 1, 2, 3`,
    [userId]
  );
  return categoryStates(
    limits.rows.map((r: any) => ({ ...r, amount: Number(r.amount) })),
    spent.rows.map((r: any) => ({ ...r, total: Number(r.total) })),
    month, year,
  );
}

export async function loadReserved(userId: number, today: string): Promise<Reserved> {
  const { month, year } = monthYearOf(today);
  const states = await loadCategoryStates(userId, month, year);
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
