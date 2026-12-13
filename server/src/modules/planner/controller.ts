import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { getToday } from '../../utils/dates';
import { loadSchedule } from '../../services/reserved';
import { periodNumber, periodIndex } from '../../services/budget-math';
import {
  buildPlan, itemsToCopy, planLimits, planRange, shiftMonth, suggestItems,
  NewPlanItem, PlanInput, PlanItem,
} from '../../services/planner';
import { saveLimit } from '../../controllers/budgets';

const money = (value: unknown) => Number(value ?? 0);

async function loadItems(userId: number, month: string): Promise<PlanItem[]> {
  const result = await pool.query(
    'SELECT id, kind, name, category_id, amount, pay_slot FROM plan_items WHERE user_id = $1 AND month = $2 ORDER BY id',
    [userId, month]
  );
  return result.rows.map((row: any) => ({ ...row, amount: money(row.amount) }));
}

async function loadPlanInput(userId: number, month: string, today: string): Promise<PlanInput> {
  const { paydays, paidOn } = await loadSchedule(userId);
  const { from } = planRange(month, paydays, paidOn);
  // Far enough back for the usual monthly spending and the last salary.
  const recent = `${shiftMonth(today.slice(0, 7), -4)}-01`;
  const [items, previous, bills, debts, excluded, transactions] = await Promise.all([
    loadItems(userId, month),
    pool.query('SELECT COUNT(*) AS n FROM plan_items WHERE user_id = $1 AND month = $2', [userId, shiftMonth(month, -1)]),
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
  ]);
  return {
    month,
    today,
    paydays,
    paidOn,
    items,
    previousItems: Number(previous.rows[0]?.n ?? 0),
    bills: bills.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
    debts: debts.rows.map((row: any) => ({
      ...row, current_balance: money(row.current_balance), minimum_payment: money(row.minimum_payment),
    })),
    excluded: excluded.rows,
    transactions: transactions.rows.map((row: any) => ({ ...row, amount: money(row.amount) })),
  };
}

async function insertItems(userId: number, month: string, items: NewPlanItem[]): Promise<number> {
  if (!items.length) return 0;
  const params: unknown[] = [userId, month];
  const rows = items.map((item) => {
    const start = params.length;
    params.push(item.kind, item.name, item.category_id, item.amount, item.pay_slot);
    return `($1, $2, $${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5})`;
  });
  await pool.query(
    `INSERT INTO plan_items (user_id, month, kind, name, category_id, amount, pay_slot) VALUES ${rows.join(', ')}`,
    params
  );
  return items.length;
}

// GET /api/planner?month=YYYY-MM — next month when none is given.
export async function getPlan(req: Request, res: Response) {
  try {
    const today = getToday(req);
    const wanted = typeof req.query.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month)
      ? req.query.month : shiftMonth(today.slice(0, 7), 1);
    res.json(buildPlan(await loadPlanInput(userIdOf(req), wanted, today)));
  } catch (err: any) {
    console.error('Error building plan:', err.message);
    res.status(500).json({ error: 'Failed to load the plan' });
  }
}

// POST /api/planner/items
export async function createItem(req: Request, res: Response) {
  try {
    const { month, kind, name, category_id, amount, pay_slot } = req.body;
    const result = await pool.query(
      `INSERT INTO plan_items (user_id, month, kind, name, category_id, amount, pay_slot)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, kind, name, category_id, amount, pay_slot`,
      [userIdOf(req), month, kind, name, kind === 'income' ? null : category_id, amount, pay_slot]
    );
    res.status(201).json({ ...result.rows[0], amount: money(result.rows[0].amount) });
  } catch (err: any) {
    console.error('Error adding plan line:', err.message);
    res.status(500).json({ error: 'Failed to add to the plan' });
  }
}

// PUT /api/planner/items/:id
export async function updateItem(req: Request, res: Response) {
  try {
    const params: unknown[] = [req.params.id, userIdOf(req)];
    const set: string[] = [];
    for (const column of ['name', 'category_id', 'amount', 'pay_slot']) {
      if (req.body[column] === undefined) continue;
      params.push(req.body[column]);
      set.push(`${column} = $${params.length}`);
    }
    const result = await pool.query(
      `UPDATE plan_items SET ${set.join(', ')} WHERE id = $1 AND user_id = $2
       RETURNING id, kind, name, category_id, amount, pay_slot`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'That line is no longer there' });
    res.json({ ...result.rows[0], amount: money(result.rows[0].amount) });
  } catch (err: any) {
    console.error('Error updating plan line:', err.message);
    res.status(500).json({ error: 'Failed to save the line' });
  }
}

// DELETE /api/planner/items/:id
export async function deleteItem(req: Request, res: Response) {
  try {
    const result = await pool.query('DELETE FROM plan_items WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, userIdOf(req)]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'That line is no longer there' });
    res.json({ message: 'Removed from the plan', id: Number(req.params.id) });
  } catch (err: any) {
    console.error('Error deleting plan line:', err.message);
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

// POST /api/planner/fill: add lines worked out from the account's own records.
export async function fillPlan(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { month } = req.body;
    const input = await loadPlanInput(userId, month, getToday(req));
    const limits = await pool.query(
      `SELECT DISTINCT ON (category_id) category_id, amount FROM budgets
        WHERE user_id = $1 ORDER BY category_id, year DESC, month DESC, start_day DESC`,
      [userId]
    );
    const added = suggestItems(input, limits.rows.map((row: any) => ({ category_id: row.category_id, amount: money(row.amount) })));
    res.json({ added: await insertItems(userId, month, added) });
  } catch (err: any) {
    console.error('Error filling plan:', err.message);
    res.status(500).json({ error: 'Failed to fill the plan' });
  }
}

// POST /api/planner/copy: add the month before's lines that this month lacks.
export async function copyPlan(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { month } = req.body;
    const [before, now] = await Promise.all([loadItems(userId, shiftMonth(month, -1)), loadItems(userId, month)]);
    res.json({ added: await insertItems(userId, month, itemsToCopy(before, now)) });
  } catch (err: any) {
    console.error('Error copying plan:', err.message);
    res.status(500).json({ error: 'Failed to copy the plan' });
  }
}

// POST /api/planner/limits: use the planned spending as budget limits.
export async function applyLimits(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const input = await loadPlanInput(userId, req.body.month, getToday(req));
    const limits = planLimits(input);
    for (const limit of limits) {
      const period = periodNumber(periodIndex(limit.date, input.paydays, input.paidOn), input.paydays, input.paidOn);
      await saveLimit(userId, limit.category_id, limit.amount, period, limit.date, null);
    }
    res.json({ saved: limits.length, categories: new Set(limits.map((l) => l.category_id)).size });
  } catch (err: any) {
    console.error('Error saving limits from plan:', err.message);
    res.status(500).json({ error: 'Failed to save the limits' });
  }
}
