// Each account has its own categories, copied from the defaults (the rows with
// no owner) the first time it needs them.
import { Pool, PoolClient } from 'pg';
import pool from '../db/connection';
import { withTransaction } from '../utils/db';

type Queryable = Pool | PoolClient;

/** SQL condition: the categories the account in `$param` may use. */
export const visibleCategories = (param: string) =>
  `(user_id = ${param} OR (user_id IS NULL AND NOT EXISTS (SELECT 1 FROM categories WHERE user_id = ${param})))`;

/**
 * Gives the account its own copy of the defaults, and moves its existing
 * transactions, budgets and bills onto that copy. Does nothing once done.
 */
export async function ensureUserCategories(userId: number): Promise<void> {
  const owned = 'SELECT 1 FROM categories WHERE user_id = $1 LIMIT 1';
  if ((await pool.query(owned, [userId])).rows.length > 0) return;

  await withTransaction(async client => {
    // Two requests can arrive together; the second waits, then finds the copy.
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if ((await client.query(owned, [userId])).rows.length > 0) return;

    await client.query(
      `INSERT INTO categories (name, icon, type, budget_group, user_id, source_id)
       SELECT name, icon, type, budget_group, $1, id FROM categories WHERE user_id IS NULL ORDER BY id`,
      [userId]
    );
    for (const table of ['transactions', 'budgets', 'bills_and_items']) {
      await client.query(
        `UPDATE ${table} r SET category_id = c.id FROM categories c
          WHERE c.user_id = $1 AND c.source_id = r.category_id AND r.user_id = $1`,
        [userId]
      );
    }
  });
}

export async function isUsableCategory(userId: number, categoryId: number): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM categories WHERE id = $1 AND ${visibleCategories('$2')}`,
    [categoryId, userId]
  );
  return result.rows.length > 0;
}

/**
 * The account's category to file an automatic expense under: the one with the
 * expected name, else any in the budget group. Recreated if all were removed,
 * because the group decides whether the money counts as saved or spent.
 * Call ensureUserCategories first.
 */
export async function categoryForGroup(
  db: Queryable, userId: number, group: 'savings' | 'debt_payments', name: string, icon: string,
): Promise<number> {
  const found = await db.query(
    `SELECT id FROM categories WHERE user_id = $1 AND budget_group = $2
      ORDER BY (name = $3) DESC, id LIMIT 1`,
    [userId, group, name]
  );
  if (found.rows.length > 0) return found.rows[0].id;
  const created = await db.query(
    `INSERT INTO categories (name, icon, type, budget_group, user_id)
     VALUES ($1, $2, 'expense', $3, $4) RETURNING id`,
    [name, icon, group, userId]
  );
  return created.rows[0].id;
}
