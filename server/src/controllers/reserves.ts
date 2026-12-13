// Money set aside by hand: still the user's, already spoken for.
import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { withTransaction } from '../utils/db';

const idOf = (value: string) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

// GET /api/reserves
export async function getReserves(req: Request, res: Response) {
  try {
    const result = await pool.query('SELECT * FROM reserves WHERE user_id = $1 ORDER BY id', [userIdOf(req)]);
    res.json({ data: result.rows, total: result.rows.reduce((sum: number, r: any) => sum + Number(r.amount), 0) });
  } catch (err: any) {
    console.error('Error fetching set-aside money:', err.message);
    res.status(500).json({ error: 'Failed to fetch set-aside money' });
  }
}

// POST /api/reserves
export async function createReserve(req: Request, res: Response) {
  try {
    const { name, icon, amount } = req.body;
    const result = await pool.query(
      'INSERT INTO reserves (user_id, name, icon, amount) VALUES ($1, $2, $3, $4) RETURNING *',
      [userIdOf(req), name, icon || '📌', amount]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error setting money aside:', err.message);
    res.status(500).json({ error: 'Failed to set the money aside' });
  }
}

// PUT /api/reserves/:id
export async function updateReserve(req: Request, res: Response) {
  try {
    const id = idOf(req.params.id);
    const { name, icon, amount } = req.body;
    const result = id && await pool.query(
      `UPDATE reserves SET name = COALESCE($1, name), icon = COALESCE($2, icon), amount = COALESCE($3, amount), updated_at = NOW()
        WHERE id = $4 AND user_id = $5 RETURNING *`,
      [name ?? null, icon || null, amount ?? null, id, userIdOf(req)]
    );
    if (!result || result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating set-aside money:', err.message);
    res.status(500).json({ error: 'Failed to update' });
  }
}

// DELETE /api/reserves/:id: the money is free to spend again.
export async function deleteReserve(req: Request, res: Response) {
  try {
    const id = idOf(req.params.id);
    const result = id && await pool.query(
      'DELETE FROM reserves WHERE id = $1 AND user_id = $2 RETURNING id', [id, userIdOf(req)]);
    if (!result || result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Removed', id });
  } catch (err: any) {
    console.error('Error removing set-aside money:', err.message);
    res.status(500).json({ error: 'Failed to remove' });
  }
}

// POST /api/reserves/:id/spend: record the expense and lower what is set aside.
export async function spendReserve(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const id = idOf(req.params.id);
    const { category_id, description, date, wallet_id } = req.body;
    const amount = Math.round(req.body.amount * 100) / 100;
    if (amount <= 0) return res.status(400).json({ error: 'Amount must be at least 0.01' });

    const outcome = await withTransaction(async client => {
      const reserve = id && (await client.query(
        'SELECT * FROM reserves WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId])).rows[0];
      if (!reserve) return { status: 404, body: { error: 'Not found' } };
      if (amount > Number(reserve.amount)) {
        return { status: 400, body: { error: 'That is more than is set aside. Add to it first.' } };
      }
      const updated = await client.query(
        'UPDATE reserves SET amount = amount - $1, updated_at = NOW() WHERE id = $2 RETURNING *', [amount, id]);
      const transaction = await client.query(
        `INSERT INTO transactions (user_id, type, amount, category_id, description, date, wallet_id, reserve_id)
         VALUES ($1, 'expense', $2, $3, $4, $5, $6, $7) RETURNING *`,
        [userId, amount, category_id || null, description || reserve.name, date || getToday(req), wallet_id ?? null, id]
      );
      return { status: 201, body: { reserve: updated.rows[0], transaction: transaction.rows[0] } };
    });

    res.status(outcome.status).json(outcome.body);
  } catch (err: any) {
    console.error('Error spending set-aside money:', err.message);
    res.status(500).json({ error: 'Failed to record the spending' });
  }
}
