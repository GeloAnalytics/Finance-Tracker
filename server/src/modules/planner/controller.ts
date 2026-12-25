import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { getToday } from '../../utils/dates';
import { periodAt } from '../../services/budget-math';
import { buildPlan, usualLimits } from '../../services/planner';
import { loadPlanInputs } from '../../services/plan-data';
import { saveLimit } from '../../controllers/budgets';

const money = (value: unknown) => Number(value ?? 0);
const ITEM_COLUMNS = 'id, name, amount, pay_slot';
const item = (row: any) => ({ ...row, amount: money(row.amount) });

// GET /api/planner?date= (any day in the wanted pay period; today if none)
export async function getPlan(req: Request, res: Response) {
  try {
    const today = getToday(req);
    const asked = typeof req.query.date === 'string' ? req.query.date : '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today;
    const [input] = await loadPlanInputs(userIdOf(req), [date], today);
    res.json(buildPlan(input));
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
    const [input] = await loadPlanInputs(userId, [req.body.date], getToday(req));
    const limits = usualLimits(input);
    for (const limit of limits) {
      const { paydays, paidOn, joined } = input;
      const period = periodAt(limit.date, paydays, paidOn, joined);
      await saveLimit(userId, limit.category_id, limit.amount, period, limit.date, null);
    }
    res.json({ added: limits.length });
  } catch (err: any) {
    console.error('Error filling limits:', err.message);
    res.status(500).json({ error: 'Failed to fill in the limits' });
  }
}
