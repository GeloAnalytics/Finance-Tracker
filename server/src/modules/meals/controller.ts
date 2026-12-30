import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { addToGroceryList } from '../groceries';
import { mealRangeSchema } from './schemas';
import { reportError } from '../../utils/error-report';

const ENTRY_SELECT = `
  SELECT e.id, e.date, e.slot, e.dish_id, COALESCE(d.name, e.title) AS title, d.kind AS dish_kind
  FROM meal_plan_entries e
  LEFT JOIN dishes d ON d.id = e.dish_id AND d.user_id = e.user_id`;

const SLOT_ORDER = `CASE e.slot WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END`;

// GET /api/meals?from=YYYY-MM-DD&to=YYYY-MM-DD
export async function getMeals(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const range = mealRangeSchema.safeParse(req.query);
    if (!range.success) {
      return res.status(400).json({ error: range.error.issues[0]?.message || 'Invalid date range' });
    }
    const result = await pool.query(
      `${ENTRY_SELECT} WHERE e.user_id = $1 AND e.date BETWEEN $2 AND $3 ORDER BY e.date, ${SLOT_ORDER}, e.id`,
      [userId, range.data.from, range.data.to]
    );
    res.json(result.rows);
  } catch (err: any) {
    reportError('Error fetching meals', err);
    res.status(500).json({ error: 'Failed to fetch meals' });
  }
}

// Resolves the stored title: a chosen dish gives its name, otherwise free text.
async function titleFor(userId: number, dishId: number | null | undefined, title: string | null | undefined) {
  if (dishId) {
    const dish = await pool.query('SELECT name FROM dishes WHERE id = $1 AND user_id = $2', [dishId, userId]);
    return dish.rows.length ? (dish.rows[0].name as string) : null;
  }
  return title ?? null;
}

// POST /api/meals
export async function createMeal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { date, slot, dish_id, title } = req.body;
    const resolved = await titleFor(userId, dish_id, title);
    if (resolved === null) {
      return res.status(404).json({ error: 'Dish not found' });
    }
    const inserted = await pool.query(
      `INSERT INTO meal_plan_entries (user_id, date, slot, dish_id, title)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, date, slot, dish_id || null, resolved]
    );
    const full = await pool.query(`${ENTRY_SELECT} WHERE e.id = $1 AND e.user_id = $2`, [inserted.rows[0].id, userId]);
    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    reportError('Error creating meal', err);
    res.status(500).json({ error: 'Failed to plan meal' });
  }
}

// PUT /api/meals/:id — move to another day or slot, or swap the meal.
export async function updateMeal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { date, slot, dish_id, title } = req.body;

    const setClauses: string[] = [];
    const params: any[] = [];
    const set = (column: string, value: unknown) => {
      params.push(value);
      setClauses.push(`${column} = $${params.length}`);
    };
    if (date !== undefined) set('date', date);
    if (slot !== undefined) set('slot', slot);
    if (dish_id !== undefined || title !== undefined) {
      // The schema guarantees a dish or a name, so null here means the dish
      // is not this account's.
      const resolved = await titleFor(userId, dish_id, title);
      if (resolved === null) {
        return res.status(404).json({ error: 'Dish not found' });
      }
      set('dish_id', dish_id || null);
      set('title', resolved);
    }

    params.push(id, userId);
    const result = await pool.query(
      `UPDATE meal_plan_entries SET ${setClauses.join(', ')}
       WHERE id = $${params.length - 1} AND user_id = $${params.length} RETURNING id`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Meal not found' });
    }
    const full = await pool.query(`${ENTRY_SELECT} WHERE e.id = $1 AND e.user_id = $2`, [id, userId]);
    res.json(full.rows[0]);
  } catch (err: any) {
    reportError('Error updating meal', err);
    res.status(500).json({ error: 'Failed to update meal' });
  }
}

// DELETE /api/meals/:id
export async function deleteMeal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query('DELETE FROM meal_plan_entries WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Meal not found' });
    }
    res.json({ message: 'Meal removed', id: parseInt(id) });
  } catch (err: any) {
    reportError('Error deleting meal', err);
    res.status(500).json({ error: 'Failed to remove meal' });
  }
}

// POST /api/meals/shopping-list { from, to } — the ingredients for every dish
// planned in the range, added to the grocery list. A dish planned twice counts twice.
export async function mealsToGroceries(req: Request, res: Response) {
  let client;
  try {
    const userId = userIdOf(req);
    const ingredients = await pool.query(
      `SELECT i.name, i.quantity, i.unit
       FROM meal_plan_entries e
       JOIN dishes d ON d.id = e.dish_id AND d.user_id = e.user_id
       JOIN dish_ingredients i ON i.dish_id = d.id
       WHERE e.user_id = $1 AND e.date BETWEEN $2 AND $3
       ORDER BY e.date, e.id, i.sort_order, i.id`,
      [userId, req.body.from, req.body.to]
    );
    if (ingredients.rows.length === 0) {
      return res.json({ added: 0, merged: 0 });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    const outcome = await addToGroceryList(client, userId, ingredients.rows);
    await client.query('COMMIT');
    res.json(outcome);
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    reportError('Error building shopping list', err);
    res.status(500).json({ error: 'Failed to build shopping list' });
  } finally {
    client?.release();
  }
}
