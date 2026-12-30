import { Request, Response } from 'express';
import pool from '../../db/connection';
import { userIdOf } from '../../utils/user';
import { withTransaction } from '../../utils/db';
import { loadLoans, loanToLendUnder } from '../../services/lending';
import { reportError } from '../../utils/error-report';

// GET /api/lending: everyone the user lent money to, and what each still owes.
export async function getLoans(req: Request, res: Response) {
  try {
    const data = await loadLoans(userIdOf(req));
    res.json({ data, total_owed: Math.round(data.reduce((sum, loan) => sum + loan.owed, 0) * 100) / 100 });
  } catch (err: any) {
    reportError('Error fetching money lent', err);
    res.status(500).json({ error: 'Failed to load the money you lent' });
  }
}

// POST /api/lending: money lent before the user kept records. The balance never
// held it, so no entry is made.
export async function addUntracked(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { name, amount, due_date } = req.body;
    const loan = await withTransaction(async (client) => {
      const { id } = await loanToLendUnder(client, userId, { new_loan: { name, due_date } });
      await client.query('UPDATE loans_given SET untracked = untracked + $1 WHERE id = $2', [amount, id]);
      return (await loadLoans(userId, client, id))[0];
    });
    res.status(201).json(loan);
  } catch (err: any) {
    reportError('Error adding money lent', err);
    res.status(500).json({ error: 'Failed to save the money you lent' });
  }
}

// PUT /api/lending/:id
export async function updateLoan(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const id = Number(req.params.id);
    const { name, due_date, untracked, forgiven } = req.body;
    const result = await pool.query(
      `UPDATE loans_given SET name = COALESCE($1, name), due_date = CASE WHEN $2 THEN $3::date ELSE due_date END,
          untracked = COALESCE($4, untracked), forgiven = COALESCE($5, forgiven), updated_at = NOW()
        WHERE id = $6 AND user_id = $7 RETURNING id`,
      [name ?? null, due_date !== undefined, due_date ?? null, untracked ?? null, forgiven ?? null, id, userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json((await loadLoans(userId, pool, id))[0]);
  } catch (err: any) {
    reportError('Error updating money lent', err);
    res.status(500).json({ error: 'Failed to save the change' });
  }
}

// DELETE /api/lending/:id: the entries stay, so the balance does not change.
export async function deleteLoan(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    const result = await pool.query('DELETE FROM loans_given WHERE id = $1 AND user_id = $2 RETURNING id', [id, userIdOf(req)]);
    if (!result.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Removed', id });
  } catch (err: any) {
    reportError('Error removing money lent', err);
    res.status(500).json({ error: 'Failed to remove it' });
  }
}
