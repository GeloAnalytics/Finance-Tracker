import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { getToday } from '../../utils/dates';
import { loadSchedule, LIMIT_DATE } from '../../services/reserved';
import { periodNumber, periodIndex } from '../../services/budget-math';
import { buildPlan, monthOf, planRange, shiftMonth, usualLimits, PlanInput } from '../../services/planner';
import { saveLimit } from '../../controllers/budgets';
import { visibleCategories } from '../../services/categories';

const money = (value: unknown) => Number(value ?? 0);
const ITEM_COLUMNS = 'id, name, amount, pay_slot';
const item = (row: any) => ({ ...row, amount: money(row.amount) });

/** Everything needed to plan the month holding the pay period around `date`. */
async function loadPlanInput(userId: number, date: string, today: string): Promise<PlanInput> {
  const { paydays, paidOn } = await loadSchedule(userId);
  const month = monthOf(date, paydays, paidOn);
  const { from, to } = planRange(month, paydays, paidOn);
  // Far enough back for the usual monthly spending and the last salary.
  const recent = `${shiftMonth(today.slice(0, 7), -4)}-01`;
  const [items, bills, debts, excluded, transactions, limits, debtCategory] = await Promise.all([
    pool.query(
      `SELECT ${ITEM_COLUMNS} FROM plan_items WHERE user_id = $1 AND month = $2 AND kind = 'income' ORDER BY id`,
      [userId, month]
    ),
    pool.query(
      `SELECT id, item_type, name, amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date, category_id, status,
              repeat_monthly, repeat_day, repeat_left, paid_transaction_id
         FROM bills_and_items WHERE user_id = $1`,
      [userId]
    ),
    pool.query('SELECT id, name, current_balance, minimum_payment, due_date, is_active FROM debts WHERE user_id = $1', [userId]),
    pool.query('SELECT source, ref_id FROM plan_exclusions WHERE user_id = $1 AND month = $2', [userId, month]),
    pool.query(
      `SELECT t.id, t.type, t.amount, t.category_id, TO_CHAR(t.date, 'YYYY-MM-DD') AS date, t.debt_id,
              COALESCE(LOWER(c.name) = 'salary', FALSE) AS is_salary
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
        WHERE t.user_id = $1 AND t.date >= $2::date`,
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
  return {
    month,
    date,
    today,
    paydays,
    paidOn,
    items: items.rows.map(item),
    bills: bills.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    debts: debts.rows.map((row: any) => ({
      ...row, current_balance: money(row.current_balance), minimum_payment: money(row.minimum_payment),
    })),
    debtCategory: debtCategory.rows[0]?.id ?? null,
    excluded: excluded.rows,
    transactions: transactions.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    limits: limits.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
  };
}

// GET /api/planner?date= (any day in the wanted pay period; today if none)
export async function getPlan(req: Request, res: Response) {
  try {
    const today = getToday(req);
    const asked = typeof req.query.date === 'string' ? req.query.date : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today;
    res.json(buildPlan(await loadPlanInput(userIdOf(req), date, today)));
  } catch (err: any) {
    console.error('Error building plan:', err.message);
    res.status(500).json({ error: 'Failed to load the plan' });
  }
}

// POST /api/planner/items: income expected in a month.
export async function createItem(req: Request, res: Response) {
  try {
    const { month, name, amount, pay_slot } = req.body;
    const result = await pool.query(
      `INSERT INTO plan_items (user_id, month, kind, name, amount, pay_slot)
       VALUES ($1, $2, 'income', $3, $4, $5) RETURNING ${ITEM_COLUMNS}`,
      [userIdOf(req), month, name, amount, pay_slot]
    );
    res.status(201).json(item(result.rows[0]));
  } catch (err: any) {
    console.error('Error adding expected income:', err.message);
    res.status(500).json({ error: 'Failed to add the income' });
  }
}

// PUT /api/planner/items/:id
export async function updateItem(req: Request, res: Response) {
  try {
    const params: unknown[] = [req.params.id, userIdOf(req)];
    const set: string[] = [];
    for (const column of ['name', 'amount', 'pay_slot']) {
      if (req.body[column] === undefined) continue;
      params.push(req.body[column]);
      set.push(`${column} = $${params.length}`);
    }
    const result = await pool.query(
      `UPDATE plan_items SET ${set.join(', ')} WHERE id = $1 AND user_id = $2 AND kind = 'income' RETURNING ${ITEM_COLUMNS}`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'That line is no longer there' });
    res.json(item(result.rows[0]));
  } catch (err: any) {
    console.error('Error updating expected income:', err.message);
    res.status(500).json({ error: 'Failed to save the income' });
  }
}

// DELETE /api/planner/items/:id
export async function deleteItem(req: Request, res: Response) {
  try {
    const result = await pool.query('DELETE FROM plan_items WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, userIdOf(req)]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'That line is no longer there' });
    res.json({ message: 'Removed', id: Number(req.params.id) });
  } catch (err: any) {
    console.error('Error deleting expected income:', err.message);
    res.status(500).json({ error: 'Failed to remove the line' });
  }
}

// PUT /api/planner/excluded: leave a bill or debt out of one month, or put it back.
export async function setExcluded(req: Request, res: Response) {
  try {
    const { month, source, ref_id, excluded } = req.body;
    await pool.query(
      excluded
        ? 'INSERT INTO plan_exclusions (user_id, month, source, ref_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING'
        : 'DELETE FROM plan_exclusions WHERE user_id = $1 AND month = $2 AND source = $3 AND ref_id = $4',
      [userIdOf(req), month, source, ref_id]
    );
    res.json({ excluded });
  } catch (err: any) {
    console.error('Error changing plan exclusion:', err.message);
    res.status(500).json({ error: 'Failed to save that' });
  }
}

// POST /api/planner/fill: limits for a pay period from the usual spending.
export async function fillLimits(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const input = await loadPlanInput(userId, req.body.date, getToday(req));
    const limits = usualLimits(input);
    for (const limit of limits) {
      const period = periodNumber(periodIndex(limit.date, input.paydays, input.paidOn), input.paydays, input.paidOn);
      await saveLimit(userId, limit.category_id, limit.amount, period, limit.date, null);
    }
    res.json({ added: limits.length });
  } catch (err: any) {
    console.error('Error filling limits:', err.message);
    res.status(500).json({ error: 'Failed to fill in the limits' });
  }
}
