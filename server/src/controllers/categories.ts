import { Request, Response } from 'express';
import pool from '../db/connection';
import { ensureUserCategories } from '../services/categories';
import { withTransaction } from '../utils/db';
import { userIdOf } from '../utils/user';
import { reportError } from '../utils/error-report';

const SPENDABLE = "type IN ('expense', 'both')";

async function nameTaken(userId: number, name: string, exceptId = 0): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM categories WHERE user_id = $1 AND ${SPENDABLE} AND LOWER(name) = LOWER($2) AND id <> $3`,
    [userId, name, exceptId]
  );
  return result.rows.length > 0;
}

// GET /api/categories?type=
export async function getCategories(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    await ensureUserCategories(userId);
    const { type } = req.query;
    // use_count: the records that would be left uncategorized by deleting it.
    let query = `SELECT c.id, c.name, c.icon, c.type, c.budget_group,
        (SELECT COUNT(*)::int FROM transactions t WHERE t.category_id = c.id)
        + (SELECT COUNT(*)::int FROM bills_and_items b WHERE b.category_id = c.id AND b.status = 'pending') AS use_count
      FROM categories c WHERE c.user_id = $1`;
    const params: any[] = [userId];
    if (type) { query += " AND (c.type = $2 OR c.type = 'both')"; params.push(type); }
    query += ' ORDER BY c.budget_group NULLS FIRST, c.name';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err: any) {
    reportError('Error fetching categories', err);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
}

// POST /api/categories: a new expense category.
export async function createCategory(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { name, icon, budget_group } = req.body;
    await ensureUserCategories(userId);
    if (await nameTaken(userId, name)) {
      return res.status(409).json({ error: 'You already have a category with that name' });
    }
    const result = await pool.query(
      `INSERT INTO categories (name, icon, type, budget_group, user_id)
       VALUES ($1, $2, 'expense', $3, $4) RETURNING id, name, icon, type, budget_group`,
      [name, icon || '🏷️', budget_group, userId]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    reportError('Error creating category', err);
    res.status(500).json({ error: 'Failed to create category' });
  }
}

// PUT /api/categories/:id
export async function updateCategory(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(404).json({ error: 'Category not found' });
    const { name, icon, budget_group } = req.body;
    await ensureUserCategories(userId);
    if (name !== undefined && await nameTaken(userId, name, id)) {
      return res.status(409).json({ error: 'You already have a category with that name' });
    }

    const setClauses: string[] = [];
    const params: any[] = [];
    for (const [column, value] of Object.entries({ name, icon, budget_group })) {
      if (value !== undefined && value !== '') setClauses.push(`${column} = $${params.push(value)}`);
    }
    if (setClauses.length === 0) return res.status(400).json({ error: 'Nothing to change' });
    const result = await pool.query(
      `UPDATE categories SET ${setClauses.join(', ')}
        WHERE id = $${params.push(id)} AND user_id = $${params.push(userId)} AND ${SPENDABLE}
        RETURNING id, name, icon, type, budget_group`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Category not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    reportError('Error updating category', err);
    res.status(500).json({ error: 'Failed to update category' });
  }
}

// DELETE /api/categories/:id?move_to=
// Its transactions and bills move to `move_to`, or become uncategorized. Its
// budget limits are removed with it.
export async function deleteCategory(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const id = Number(req.params.id);
    const moveTo = req.query.move_to ? Number(req.query.move_to) : null;
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(404).json({ error: 'Category not found' });
    if (moveTo !== null && (!Number.isSafeInteger(moveTo) || moveTo <= 0 || moveTo === id)) {
      return res.status(400).json({ error: 'Choose a different category to move records to' });
    }
    await ensureUserCategories(userId);

    const outcome = await withTransaction(async client => {
      const owned = `SELECT id FROM categories WHERE id = $1 AND user_id = $2 AND ${SPENDABLE} FOR UPDATE`;
      if ((await client.query(owned, [id, userId])).rows.length === 0) return 'missing';
      if (moveTo !== null) {
        if ((await client.query(owned, [moveTo, userId])).rows.length === 0) return 'bad-target';
        for (const table of ['transactions', 'bills_and_items', 'plan_items']) {
          await client.query(`UPDATE ${table} SET category_id = $1 WHERE category_id = $2 AND user_id = $3`, [moveTo, id, userId]);
        }
      }
      await client.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [id, userId]);
      return 'deleted';
    });

    if (outcome === 'missing') return res.status(404).json({ error: 'Category not found' });
    if (outcome === 'bad-target') return res.status(400).json({ error: 'Choose one of your categories to move records to' });
    res.json({ message: 'Category deleted', id });
  } catch (err: any) {
    reportError('Error deleting category', err);
    res.status(500).json({ error: 'Failed to delete category' });
  }
}
