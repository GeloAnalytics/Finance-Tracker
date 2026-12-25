import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';

const NET = "COALESCE(SUM(CASE WHEN type IN ('expense', 'lent') THEN -amount ELSE amount END), 0)";
const cents = (value: number) => Math.round(value * 100) / 100;

const idOf = (value: string) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

// GET /api/wallets: each wallet's balance, what is in none, and recent moves.
export async function getWallets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const wallets = await pool.query(
      `SELECT w.id, w.name, w.icon, w.opening_balance,
          w.opening_balance
          + (SELECT ${NET} FROM transactions WHERE wallet_id = w.id)
          + (SELECT COALESCE(SUM(amount), 0) FROM wallet_transfers WHERE to_wallet_id = w.id)
          - (SELECT COALESCE(SUM(amount), 0) FROM wallet_transfers WHERE from_wallet_id = w.id) AS balance
         FROM wallets w WHERE w.user_id = $1 ORDER BY w.id`,
      [userId]
    );
    const net = await pool.query(`SELECT ${NET} AS total FROM transactions WHERE user_id = $1`, [userId]);
    const transfers = await pool.query(
      `SELECT t.id, t.from_wallet_id, t.to_wallet_id, t.amount, t.date, t.note
         FROM wallet_transfers t WHERE t.user_id = $1 ORDER BY t.date DESC, t.id DESC LIMIT 20`,
      [userId]
    );
    const opening = wallets.rows.reduce((sum: number, w: any) => sum + Number(w.opening_balance), 0);
    const inWallets = wallets.rows.reduce((sum: number, w: any) => sum + Number(w.balance), 0);
    const total = cents(opening + Number(net.rows[0].total));
    res.json({ data: wallets.rows, total, unassigned: cents(total - inWallets), transfers: transfers.rows });
  } catch (err: any) {
    console.error('Error fetching wallets:', err.message);
    res.status(500).json({ error: 'Failed to fetch wallets' });
  }
}

// POST /api/wallets
export async function createWallet(req: Request, res: Response) {
  try {
    const { name, icon, opening_balance } = req.body;
    const result = await pool.query(
      'INSERT INTO wallets (user_id, name, icon, opening_balance) VALUES ($1, $2, $3, $4) RETURNING *',
      [userIdOf(req), name, icon || '👛', opening_balance ?? 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error creating wallet:', err.message);
    res.status(500).json({ error: 'Failed to create wallet' });
  }
}

// PUT /api/wallets/:id
export async function updateWallet(req: Request, res: Response) {
  try {
    const id = idOf(req.params.id);
    const { name, icon, opening_balance } = req.body;
    const result = id && await pool.query(
      `UPDATE wallets SET name = COALESCE($1, name), icon = COALESCE($2, icon), opening_balance = COALESCE($3, opening_balance)
        WHERE id = $4 AND user_id = $5 RETURNING *`,
      [name ?? null, icon || null, opening_balance ?? null, id, userIdOf(req)]
    );
    if (!result || result.rows.length === 0) return res.status(404).json({ error: 'Wallet not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating wallet:', err.message);
    res.status(500).json({ error: 'Failed to update wallet' });
  }
}

// DELETE /api/wallets/:id: its transactions stay, no longer in any wallet.
export async function deleteWallet(req: Request, res: Response) {
  try {
    const id = idOf(req.params.id);
    const result = id && await pool.query(
      'DELETE FROM wallets WHERE id = $1 AND user_id = $2 RETURNING id', [id, userIdOf(req)]);
    if (!result || result.rows.length === 0) return res.status(404).json({ error: 'Wallet not found' });
    res.json({ message: 'Wallet deleted', id });
  } catch (err: any) {
    console.error('Error deleting wallet:', err.message);
    res.status(500).json({ error: 'Failed to delete wallet' });
  }
}

// POST /api/wallets/transfers
export async function createTransfer(req: Request, res: Response) {
  try {
    const { from_wallet_id, to_wallet_id, amount, date, note } = req.body;
    const result = await pool.query(
      `INSERT INTO wallet_transfers (user_id, from_wallet_id, to_wallet_id, amount, date, note)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [userIdOf(req), from_wallet_id ?? null, to_wallet_id ?? null, amount, date || getToday(req), note || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error moving money:', err.message);
    res.status(500).json({ error: 'Failed to move the money' });
  }
}

// DELETE /api/wallets/transfers/:id
export async function deleteTransfer(req: Request, res: Response) {
  try {
    const id = idOf(req.params.id);
    const result = id && await pool.query(
      'DELETE FROM wallet_transfers WHERE id = $1 AND user_id = $2 RETURNING id', [id, userIdOf(req)]);
    if (!result || result.rows.length === 0) return res.status(404).json({ error: 'Transfer not found' });
    res.json({ message: 'Transfer deleted', id });
  } catch (err: any) {
    console.error('Error deleting transfer:', err.message);
    res.status(500).json({ error: 'Failed to delete the transfer' });
  }
}
