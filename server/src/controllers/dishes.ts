import { Request, Response } from 'express';
import pool from '../db/connection';
import { userIdOf } from '../utils/user';
import { addToGroceryList } from '../services/grocery';

interface IngredientInput {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

const DISH_SELECT = `
  SELECT d.id, d.name, d.kind, d.meal_types, d.servings, d.prep_minutes, d.instructions, d.is_favorite, d.created_at,
         COALESCE(
           (SELECT json_agg(json_build_object('id', i.id, 'name', i.name, 'quantity', i.quantity, 'unit', i.unit)
                            ORDER BY i.sort_order, i.id)
            FROM dish_ingredients i WHERE i.dish_id = d.id),
           '[]'::json
         ) AS ingredients
  FROM dishes d`;

async function insertIngredients(client: { query: (sql: string, params?: unknown[]) => Promise<unknown> }, dishId: number, ingredients: IngredientInput[]) {
  if (ingredients.length === 0) return;
  await client.query(
    `INSERT INTO dish_ingredients (dish_id, name, quantity, unit, sort_order)
     SELECT $1, name, quantity, unit, sort_order
     FROM unnest($2::text[], $3::numeric[], $4::text[], $5::int[]) AS t(name, quantity, unit, sort_order)`,
    [
      dishId,
      ingredients.map(i => i.name),
      ingredients.map(i => i.quantity ?? null),
      ingredients.map(i => i.unit?.trim() || null),
      ingredients.map((_, index) => index),
    ]
  );
}

// GET /api/dishes — the whole cookbook, ingredients included.
export async function getDishes(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const result = await pool.query(
      `${DISH_SELECT} WHERE d.user_id = $1 ORDER BY d.is_favorite DESC, LOWER(d.name) ASC LIMIT 500`,
      [userId]
    );
    res.json(result.rows);
  } catch (err: any) {
    console.error('Error fetching dishes:', err.message);
    res.status(500).json({ error: 'Failed to fetch dishes' });
  }
}

// POST /api/dishes
export async function createDish(req: Request, res: Response) {
  let client;
  try {
    const userId = userIdOf(req);
    const { name, kind, meal_types, servings, prep_minutes, instructions, is_favorite, ingredients } = req.body;
    client = await pool.connect();
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO dishes (user_id, name, kind, meal_types, servings, prep_minutes, instructions, is_favorite)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [userId, name, kind, meal_types, servings, prep_minutes ?? null, instructions || null, is_favorite]
    );
    const dishId = inserted.rows[0].id;
    await insertIngredients(client, dishId, ingredients);
    const full = await client.query(`${DISH_SELECT} WHERE d.id = $1 AND d.user_id = $2`, [dishId, userId]);
    await client.query('COMMIT');
    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Error creating dish:', err.message);
    res.status(500).json({ error: 'Failed to create dish' });
  } finally {
    client?.release();
  }
}

// PUT /api/dishes/:id — when `ingredients` is sent it replaces the old list.
export async function updateDish(req: Request, res: Response) {
  let client;
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { name, kind, meal_types, servings, prep_minutes, instructions, is_favorite, ingredients } = req.body;

    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    const set = (column: string, value: unknown) => {
      params.push(value);
      setClauses.push(`${column} = $${params.length}`);
    };
    if (name !== undefined) set('name', name);
    if (kind !== undefined) set('kind', kind);
    if (meal_types !== undefined) set('meal_types', meal_types);
    if (servings !== undefined) set('servings', servings);
    if (prep_minutes !== undefined) set('prep_minutes', prep_minutes);
    if (instructions !== undefined) set('instructions', instructions || null);
    if (is_favorite !== undefined) set('is_favorite', is_favorite);
    params.push(id, userId);

    client = await pool.connect();
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE dishes SET ${setClauses.join(', ')} WHERE id = $${params.length - 1} AND user_id = $${params.length} RETURNING id`,
      params
    );
    if (updated.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Dish not found' });
    }
    if (ingredients !== undefined) {
      await client.query('DELETE FROM dish_ingredients WHERE dish_id = $1', [id]);
      await insertIngredients(client, Number(id), ingredients);
    }
    const full = await client.query(`${DISH_SELECT} WHERE d.id = $1 AND d.user_id = $2`, [id, userId]);
    await client.query('COMMIT');
    res.json(full.rows[0]);
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Error updating dish:', err.message);
    res.status(500).json({ error: 'Failed to update dish' });
  } finally {
    client?.release();
  }
}

// DELETE /api/dishes/:id — meal plan entries keep their title.
export async function deleteDish(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query('DELETE FROM dishes WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Dish not found' });
    }
    res.json({ message: 'Dish deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting dish:', err.message);
    res.status(500).json({ error: 'Failed to delete dish' });
  }
}

// POST /api/dishes/:id/to-groceries — optionally scaled to a number of servings.
export async function dishToGroceries(req: Request, res: Response) {
  let client;
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const dish = await pool.query('SELECT servings FROM dishes WHERE id = $1 AND user_id = $2', [id, userId]);
    if (dish.rows.length === 0) {
      return res.status(404).json({ error: 'Dish not found' });
    }
    const factor = req.body.servings ? req.body.servings / dish.rows[0].servings : 1;

    const ingredients = await pool.query(
      `SELECT i.name, i.quantity, i.unit FROM dish_ingredients i
       JOIN dishes d ON d.id = i.dish_id
       WHERE i.dish_id = $1 AND d.user_id = $2 ORDER BY i.sort_order, i.id`,
      [id, userId]
    );
    if (ingredients.rows.length === 0) {
      return res.json({ added: 0, merged: 0 });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    const outcome = await addToGroceryList(
      client,
      userId,
      ingredients.rows.map((row: any) => ({
        name: row.name,
        quantity: row.quantity == null ? null : row.quantity * factor,
        unit: row.unit,
      }))
    );
    await client.query('COMMIT');
    res.json(outcome);
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Error adding dish to groceries:', err.message);
    res.status(500).json({ error: 'Failed to add ingredients' });
  } finally {
    client?.release();
  }
}
