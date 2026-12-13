import { Request, Response } from 'express';
import pool from '../../db/connection';
import { getToday } from '../../utils/dates';
import { userIdOf } from '../../utils/user';
import { guessAisle } from './service';
import { visibleCategories } from '../../services/categories';

// How long finished-trip items are kept for "buy again" suggestions.
const HISTORY_DAYS = 180;

// GET /api/groceries — the open list, with what it should cost.
export async function getGroceries(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const result = await pool.query(
      `SELECT id, name, quantity, unit, price, aisle, is_checked, note, created_at
       FROM grocery_items
       WHERE user_id = $1 AND archived_at IS NULL
       ORDER BY is_checked ASC, created_at ASC, id ASC`,
      [userId]
    );
    const items = result.rows;
    const sum = (rows: any[]) => rows.reduce((total, item) => total + Number(item.price), 0);
    res.json({
      data: items,
      estimated_total: sum(items),
      checked_total: sum(items.filter(item => item.is_checked)),
      remaining_count: items.filter(item => !item.is_checked).length,
    });
  } catch (err: any) {
    console.error('Error fetching groceries:', err.message);
    res.status(500).json({ error: 'Failed to fetch groceries' });
  }
}

// GET /api/groceries/suggestions — things bought before that are not on the list.
export async function getSuggestions(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const result = await pool.query(
      `SELECT name, quantity, unit, price, aisle FROM (
         SELECT DISTINCT ON (LOWER(name)) name, quantity, unit, price, aisle, archived_at
         FROM grocery_items
         WHERE user_id = $1 AND archived_at IS NOT NULL
           AND LOWER(name) NOT IN (
             SELECT LOWER(name) FROM grocery_items WHERE user_id = $1 AND archived_at IS NULL
           )
         ORDER BY LOWER(name), archived_at DESC
       ) recent
       ORDER BY archived_at DESC
       LIMIT 20`,
      [userId]
    );
    res.json(result.rows);
  } catch (err: any) {
    console.error('Error fetching grocery suggestions:', err.message);
    res.status(500).json({ error: 'Failed to fetch suggestions' });
  }
}

// POST /api/groceries
export async function createGrocery(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { name, quantity, unit, price, aisle, note } = req.body;
    const result = await pool.query(
      `INSERT INTO grocery_items (user_id, name, quantity, unit, price, aisle, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, quantity, unit, price, aisle, is_checked, note, created_at`,
      [userId, name, quantity, unit || null, price, aisle ?? guessAisle(name), note || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error creating grocery item:', err.message);
    res.status(500).json({ error: 'Failed to add item' });
  }
}

// PUT /api/groceries/:id
export async function updateGrocery(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { name, quantity, unit, price, aisle, note, is_checked } = req.body;

    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    const set = (column: string, value: unknown) => {
      params.push(value);
      setClauses.push(`${column} = $${params.length}`);
    };
    if (name !== undefined) set('name', name);
    if (quantity !== undefined) set('quantity', quantity);
    if (unit !== undefined) set('unit', unit || null);
    if (price !== undefined) set('price', price);
    if (aisle !== undefined) set('aisle', aisle);
    if (note !== undefined) set('note', note || null);
    if (is_checked !== undefined) set('is_checked', is_checked);

    params.push(id, userId);
    const result = await pool.query(
      `UPDATE grocery_items SET ${setClauses.join(', ')}
       WHERE id = $${params.length - 1} AND user_id = $${params.length} AND archived_at IS NULL
       RETURNING id, name, quantity, unit, price, aisle, is_checked, note, created_at`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating grocery item:', err.message);
    res.status(500).json({ error: 'Failed to update item' });
  }
}

// DELETE /api/groceries/:id
export async function deleteGrocery(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM grocery_items WHERE id = $1 AND user_id = $2 AND archived_at IS NULL RETURNING id',
      [id, userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json({ message: 'Item deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting grocery item:', err.message);
    res.status(500).json({ error: 'Failed to delete item' });
  }
}

// POST /api/groceries/finish — ends the trip: checked items leave the list and,
// if asked, one Groceries expense is recorded. Both happen or neither does.
export async function finishShopping(req: Request, res: Response) {
  let client;
  try {
    const userId = userIdOf(req);
    const { log_expense, amount } = req.body;
    client = await pool.connect();
    await client.query('BEGIN');

    const archived = await client.query(
      `UPDATE grocery_items SET archived_at = NOW(), updated_at = NOW()
       WHERE user_id = $1 AND archived_at IS NULL AND is_checked = TRUE
       RETURNING price`,
      [userId]
    );
    if (archived.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Check off at least one item first' });
    }

    // History only feeds the "buy again" suggestions, so it is kept for a while
    // and then dropped. Without this it would grow with every shopping trip.
    await client.query(
      `DELETE FROM grocery_items
       WHERE user_id = $1 AND archived_at IS NOT NULL AND archived_at < NOW() - INTERVAL '${HISTORY_DAYS} days'`,
      [userId]
    );

    let transaction = null;
    if (log_expense) {
      const estimated = archived.rows.reduce((total: number, row: any) => total + Number(row.price), 0);
      const spent = amount ?? estimated;
      if (spent > 0) {
        const category = await client.query(
          `SELECT id FROM categories WHERE name = 'Groceries' AND ${visibleCategories('$1')} LIMIT 1`,
          [userId]
        );
        const inserted = await client.query(
          `INSERT INTO transactions (user_id, type, amount, category_id, description, date)
           VALUES ($1, 'expense', $2, $3, $4, $5) RETURNING *`,
          [userId, spent, category.rows[0]?.id ?? null, `Groceries (${archived.rows.length} items)`, getToday(req)]
        );
        transaction = inserted.rows[0];
      }
    }

    await client.query('COMMIT');
    res.json({ archived: archived.rows.length, transaction });
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Error finishing shopping:', err.message);
    res.status(500).json({ error: 'Failed to finish shopping' });
  } finally {
    client?.release();
  }
}
