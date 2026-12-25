import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import pool from '../db/connection';
import { AUTH_COOKIE_NAME } from '../middleware/auth';
import { cookieOptions, issueSession } from './auth';
import { userIdOf } from '../utils/user';

// Every table holding one account's rows, in the order an export lists them.
// Names are constants, never input, so they are safe to put into SQL.
const EXPORT_TABLES = [
  'categories',
  'wallets',
  'wallet_transfers',
  'reserves',
  'loans_given',
  'transactions',
  'budgets',
  'user_budget_allocations',
  'bills_and_items',
  'debts',
  'savings_goals',
  'chat_messages',
  'grocery_items',
  'tasks',
  'dishes',
  'meal_plan_entries',
  'notes',
  'plan_items',
] as const;

/** The current time in whole seconds, the precision session tokens record. */
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Ends every session the account has, as of now. Uses this server's clock, the
 * same one that stamps new tokens, so a session issued right after still works.
 */
async function endAllSessions(userId: number): Promise<void> {
  await pool.query(
    'UPDATE users SET sessions_valid_after = TO_TIMESTAMP($2), updated_at = NOW() WHERE id = $1',
    [userId, nowSeconds()]
  );
}

async function passwordMatches(userId: number, password: string): Promise<{ ok: boolean; role?: string }> {
  const result = await pool.query('SELECT password_hash, role FROM users WHERE id = $1', [userId]);
  const row = result.rows[0];
  if (!row?.password_hash) return { ok: false };
  return { ok: await bcrypt.compare(password, row.password_hash), role: row.role };
}

// PUT /api/account/paydays: the days that pay periods start on.
export async function setPaydays(req: Request, res: Response) {
  try {
    const days = [...(req.body.days as number[])].sort((a, b) => a - b);
    await pool.query('UPDATE users SET pay_days = $2, updated_at = NOW() WHERE id = $1',
      [userIdOf(req), days.length ? days : null]);
    res.json({ days });
  } catch (err: any) {
    console.error('Error saving paydays:', err.message);
    res.status(500).json({ error: 'Could not save your paydays' });
  }
}

// GET /api/account/export: everything stored for the account, as one JSON file.
export async function exportAccount(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const account = await pool.query(
      'SELECT id, username, email, role, pay_days, joined_paydays::text[] AS joined_paydays, created_at FROM users WHERE id = $1',
      [userId]
    );
    const data: Record<string, unknown[]> = {};
    for (const table of EXPORT_TABLES) {
      data[table] = (await pool.query(`SELECT * FROM ${table} WHERE user_id = $1 ORDER BY id`, [userId])).rows;
    }
    // Which files each note holds, without the files themselves.
    data.note_attachments = (await pool.query(
      'SELECT id, note_id, name, mime_type, size, created_at FROM note_attachments WHERE user_id = $1 ORDER BY id',
      [userId]
    )).rows;
    data.plan_exclusions = (await pool.query(
      'SELECT month, source, ref_id FROM plan_exclusions WHERE user_id = $1 ORDER BY month, source, ref_id',
      [userId]
    )).rows;
    data.dish_ingredients = (await pool.query(
      `SELECT i.* FROM dish_ingredients i JOIN dishes d ON d.id = i.dish_id
        WHERE d.user_id = $1 ORDER BY i.dish_id, i.sort_order, i.id`,
      [userId]
    )).rows;

    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="oneharbor-export-${day}.json"`);
    res.json({
      format: 'oneharbor-export',
      version: 1,
      exported_at: new Date().toISOString(),
      account: account.rows[0] ?? null,
      ...data,
    });
  } catch (err: any) {
    console.error('Error exporting account:', err.message);
    res.status(500).json({ error: 'Could not export your data' });
  }
}

// POST /api/account/password: change the password and sign out every other session.
export async function changePassword(req: Request, res: Response) {
  const secret = process.env.JWT_SECRET;
  if (!secret) return res.status(500).json({ error: 'Server misconfigured' });
  const { current_password, new_password } = req.body;
  try {
    const userId = userIdOf(req);
    const check = await passwordMatches(userId, current_password);
    // 400, not 401: the session is fine, and 401 makes the client sign out.
    if (!check.ok) return res.status(400).json({ error: 'Your current password is incorrect' });
    if (current_password === new_password) {
      return res.status(400).json({ error: 'Choose a password different from your current one' });
    }

    // One statement: the new password and the end of every old session land together.
    const hash = await bcrypt.hash(new_password, 10);
    await pool.query(
      'UPDATE users SET password_hash = $2, sessions_valid_after = TO_TIMESTAMP($3), updated_at = NOW() WHERE id = $1',
      [userId, hash, nowSeconds()]
    );

    // A new session for this device, so changing the password here does not
    // sign this device out too.
    const token = issueSession(req.user!, secret);
    res.cookie(AUTH_COOKIE_NAME, token, cookieOptions());
    res.json({ ok: true, token });
  } catch (err: any) {
    console.error('Error changing password:', err.message);
    res.status(500).json({ error: 'Could not change your password' });
  }
}

// POST /api/account/logout-all: end every session, this one included.
export async function logoutEverywhere(req: Request, res: Response) {
  try {
    await endAllSessions(userIdOf(req));
    res.clearCookie(AUTH_COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
    res.json({ ok: true });
  } catch (err: any) {
    console.error('Error signing out everywhere:', err.message);
    res.status(500).json({ error: 'Could not sign out your other devices' });
  }
}

// DELETE /api/account: delete the account and everything in it, for good.
export async function deleteAccount(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const check = await passwordMatches(userId, req.body.password);
    if (!check.ok) return res.status(400).json({ error: 'Your password is incorrect' });
    // An administrator account is recreated from ADMIN_EMAIL on the next start,
    // and deleting the last one would leave nobody to support users.
    if (check.role === 'admin') {
      return res.status(403).json({ error: 'Administrator accounts cannot be deleted from the app' });
    }

    // Every table's user_id cascades, so this removes all of the account's data.
    await pool.query("DELETE FROM users WHERE id = $1 AND role <> 'admin'", [userId]);
    res.clearCookie(AUTH_COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
    res.json({ ok: true });
  } catch (err: any) {
    console.error('Error deleting account:', err.message);
    res.status(500).json({ error: 'Could not delete your account' });
  }
}
