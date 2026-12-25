import { Request, Response } from 'express';
import { PoolClient } from 'pg';
import pool from '../db/connection';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { withTransaction } from '../utils/db';
import { applyPaymentChange, paymentEffect, reopenPaidItem } from '../services/ledger';

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

function buildTransactionFilters(query: Request['query'], userId: number) {
  const { type, category_id, from, to, search } = query;
  let clause = ' WHERE t.user_id = $1';
  const params: any[] = [userId];
  let paramIdx = 2;

  if (type) {
    clause += ` AND t.type = $${paramIdx++}`;
    params.push(type);
  }
  if (category_id) {
    clause += ` AND t.category_id = $${paramIdx++}`;
    params.push(category_id);
  }
  if (from) {
    clause += ` AND t.date >= $${paramIdx++}`;
    params.push(from);
  }
  if (to) {
    clause += ` AND t.date <= $${paramIdx++}`;
    params.push(to);
  }
  if (search) {
    clause += ` AND (t.description ILIKE $${paramIdx} OR c.name ILIKE $${paramIdx + 1})`;
    params.push(`%${search}%`, `%${search}%`);
    paramIdx += 2;
  }

  return { clause, params, nextParamIdx: paramIdx };
}

function parsePagination(query: Request['query']) {
  const rawLimit = parseInt(query.limit as string, 10);
  const rawOffset = parseInt(query.offset as string, 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_LIMIT) : DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  return { limit, offset };
}

// GET /api/transactions?type=&category_id=&from=&to=&limit=&offset=
export async function getTransactions(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { clause, params, nextParamIdx } = buildTransactionFilters(req.query, userId);
    const { limit, offset } = parsePagination(req.query);

    const query = `
      SELECT t.*, c.name as category_name, c.icon as category_icon,
        EXISTS (SELECT 1 FROM bills_and_items b WHERE b.paid_transaction_id = t.id) AS from_bill,
        (SELECT w.name FROM wallets w WHERE w.id = t.wallet_id) AS wallet_name
      FROM transactions t
      LEFT JOIN categories c ON t.category_id = c.id
      ${clause}
      ORDER BY t.date DESC, t.created_at DESC
      LIMIT $${nextParamIdx} OFFSET $${nextParamIdx + 1}
    `;
    const result = await pool.query(query, [...params, limit, offset]);

    const countQuery = `SELECT COUNT(*) FROM transactions t LEFT JOIN categories c ON t.category_id = c.id ${clause}`;
    const countResult = await pool.query(countQuery, params);

    res.json({
      data: result.rows,
      total: parseInt(countResult.rows[0].count),
      limit,
      offset,
    });
  } catch (err: any) {
    console.error('Error fetching transactions:', err.message);
    res.status(500).json({ error: 'Failed to fetch transactions' });
  }
}

// POST /api/transactions
export async function createTransaction(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { type, amount, category_id, description, date, wallet_id } = req.body;
    // Categories sort income and spending; borrowed money is neither.
    const category = type === 'borrowed' ? null : category_id || null;

    const insert = (db: Pick<PoolClient, 'query'>, debtId: number | null) => db.query(
      `INSERT INTO transactions (user_id, type, amount, category_id, description, date, wallet_id, debt_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [userId, type, amount, category, description || null, date || getToday(req), wallet_id ?? null, debtId]
    );
    const { debt_id, new_debt } = req.body;
    const result = debt_id || new_debt ? await withTransaction(async client => {
      if (new_debt) {
        const debt = await client.query(
          `INSERT INTO debts (user_id, name, total_amount, current_balance) VALUES ($1, $2, $3, $3) RETURNING id`,
          [userId, (description || 'Borrowed money').slice(0, 100), amount]
        );
        return insert(client, debt.rows[0].id);
      }
      const debt = await client.query('SELECT id FROM debts WHERE id = $1 AND user_id = $2 FOR UPDATE', [debt_id, userId]);
      if (!debt.rows.length) return null;
      await applyPaymentChange(client, userId, { type, debt_id }, paymentEffect({ type, amount, debt_id }));
      return insert(client, debt_id);
    }) : await insert(pool, null);
    if (!result) return res.status(404).json({ error: 'Debt not found' });

    // Fetch with category info
    const full = await pool.query(
      `SELECT t.*, c.name as category_name, c.icon as category_icon 
       FROM transactions t LEFT JOIN categories c ON t.category_id = c.id 
       WHERE t.id = $1`,
      [result.rows[0].id]
    );

    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    console.error('Error creating transaction:', err.message);
    res.status(500).json({ error: 'Failed to create transaction' });
  }
}

// PUT /api/transactions/:id
export async function updateTransaction(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { type, amount, category_id, description, date, wallet_id } = req.body;

    // Dynamic SET clause so partial updates work and null values can be set explicitly
    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    let idx = 1;
    let categoryAt = -1;

    if (type !== undefined) { setClauses.push(`type = $${idx++}`); params.push(type); }
    if (amount !== undefined) { setClauses.push(`amount = $${idx++}`); params.push(amount); }
    if (category_id !== undefined || type === 'borrowed') {
      categoryAt = params.length;
      setClauses.push(`category_id = $${idx++}`);
      params.push(type === 'borrowed' ? null : category_id ?? null);
    }
    if (description !== undefined) { setClauses.push(`description = $${idx++}`); params.push(description ?? null); }
    if (date !== undefined) { setClauses.push(`date = $${idx++}`); params.push(date); }
    if (wallet_id !== undefined) { setClauses.push(`wallet_id = $${idx++}`); params.push(wallet_id); }

    params.push(id);
    const whereClause = `AND user_id = $${idx + 1}`;
    params.push(userId);

    // The change also reaches the bill, debt or goal this entry paid.
    const found = await withTransaction(async client => {
      const before = (await client.query(
        'SELECT * FROM transactions WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId])).rows[0];
      if (!before) return false;
      // Borrowed money has no category, also when only that was sent.
      if (type === undefined && before.type === 'borrowed' && categoryAt >= 0) params[categoryAt] = null;
      const after = (await client.query(
        `UPDATE transactions SET ${setClauses.join(', ')} WHERE id = $${idx} ${whereClause} RETURNING *`,
        params
      )).rows[0];

      if (after.type === before.type) {
        await applyPaymentChange(client, userId, before, paymentEffect(after) - paymentEffect(before));
        if (after.type === 'expense') {
          await client.query(
            `UPDATE bills_and_items SET amount = $1, category_id = $2, updated_at = NOW()
              WHERE paid_transaction_id = $3 AND user_id = $4`,
            [after.amount, after.category_id, before.id, userId]
          );
        }
      } else {
        // Turned into another type: it no longer pays, or adds to, anything.
        await applyPaymentChange(client, userId, before, -paymentEffect(before));
        await reopenPaidItem(client, userId, before.id);
        await client.query(
          'UPDATE transactions SET debt_id = NULL, savings_goal_id = NULL, reserve_id = NULL WHERE id = $1', [before.id]);
      }
      return true;
    });

    if (!found) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    const full = await pool.query(
      `SELECT t.*, c.name as category_name, c.icon as category_icon 
       FROM transactions t LEFT JOIN categories c ON t.category_id = c.id 
       WHERE t.id = $1`,
      [id]
    );

    res.json(full.rows[0]);
  } catch (err: any) {
    console.error('Error updating transaction:', err.message);
    res.status(500).json({ error: 'Failed to update transaction' });
  }
}

// DELETE /api/transactions/:id
export async function deleteTransaction(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const found = await withTransaction(async client => {
      const before = (await client.query(
        'SELECT * FROM transactions WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId])).rows[0];
      if (!before) return false;
      // Before the delete, which would clear the bill's link to it.
      await reopenPaidItem(client, userId, before.id);
      await client.query('DELETE FROM transactions WHERE id = $1 AND user_id = $2', [id, userId]);
      await applyPaymentChange(client, userId, before, -paymentEffect(before));
      return true;
    });
    if (!found) {
      return res.status(404).json({ error: 'Transaction not found' });
    }
    res.json({ message: 'Transaction deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting transaction:', err.message);
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
}
