import { Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { userIdOf } from '../utils/user';
import { reportError } from '../utils/error-report';

/** Refuses a wallet that belongs to another account. Run after validation. */
export async function requireOwnWallet(req: Request, res: Response, next: NextFunction) {
  const ids = [req.body?.wallet_id, req.body?.from_wallet_id, req.body?.to_wallet_id].filter(Boolean);
  if (!ids.length) return next();
  try {
    for (const id of ids) {
      const found = await pool.query('SELECT 1 FROM wallets WHERE id = $1 AND user_id = $2', [id, userIdOf(req)]);
      if (found.rows.length === 0) {
        return res.status(400).json({ error: 'That wallet no longer exists. Reload and try again.' });
      }
    }
    next();
  } catch (err: any) {
    reportError('Error checking wallet', err);
    res.status(500).json({ error: 'Failed to check the wallet' });
  }
}
