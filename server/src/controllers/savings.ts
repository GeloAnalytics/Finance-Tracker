import { Request, Response } from 'express';
import pool from '../db/connection';
import { userIdOf } from '../utils/user';

// GET /api/savings
export async function getSavingsGoals(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const result = await pool.query(
      'SELECT * FROM savings_goals WHERE user_id = $1 ORDER BY is_completed ASC, created_at DESC', [userId]);
    const totalSaved = result.rows.reduce((sum: number, g: any) => sum + parseFloat(g.current_amount), 0);
    const totalTarget = result.rows.reduce((sum: number, g: any) => sum + parseFloat(g.target_amount), 0);
    res.json({
      data: result.rows,
      total_saved: totalSaved,
      total_target: totalTarget,
      overall_progress: totalTarget > 0 ? Math.round((totalSaved / totalTarget) * 100) : 0,
    });
  } catch (err: any) {
    console.error('Error fetching savings goals:', err.message);
    res.status(500).json({ error: 'Failed to fetch savings goals' });
  }
}

// POST /api/savings
export async function createSavingsGoal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { name, target_amount, current_amount, deadline, icon } = req.body;
    const result = await pool.query(
      `INSERT INTO savings_goals (user_id, name, target_amount, current_amount, deadline, icon, is_completed)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, name, target_amount, current_amount || 0, deadline ?? null, icon || '🎯',
        Number(current_amount || 0) >= Number(target_amount)]
    );
    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error creating savings goal:', err.message);
    res.status(500).json({ error: 'Failed to create savings goal' });
  }
}

// PUT /api/savings/:id
export async function updateSavingsGoal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { name, target_amount, current_amount, deadline, icon, is_completed } = req.body;

    // Build dynamic update to avoid COALESCE preventing deadline from being cleared to NULL
    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    let idx = 1;

    if (name !== undefined) { setClauses.push(`name = $${idx++}`); params.push(name); }
    if (target_amount !== undefined) { setClauses.push(`target_amount = $${idx++}`); params.push(target_amount); }
    if (current_amount !== undefined) { setClauses.push(`current_amount = $${idx++}`); params.push(current_amount); }
    if (deadline !== undefined) { setClauses.push(`deadline = $${idx++}`); params.push(deadline ?? null); }
    if (icon !== undefined) { setClauses.push(`icon = $${idx++}`); params.push(icon); }
    if (is_completed !== undefined) {
      setClauses.push(`is_completed = $${idx++}`);
      params.push(is_completed);
    } else if (current_amount !== undefined || target_amount !== undefined) {
      // Column references in SET read the old row, so fall back to them only
      // for whichever amount this request does not change.
      setClauses.push(`is_completed = (COALESCE($${idx++}::numeric, current_amount) >= COALESCE($${idx++}::numeric, target_amount))`);
      params.push(current_amount ?? null, target_amount ?? null);
    }

    params.push(id);
    const whereClause = `AND user_id = $${idx + 1}`;
    params.push(userId);

    const result = await pool.query(
      `UPDATE savings_goals SET ${setClauses.join(', ')} WHERE id = $${idx} ${whereClause} RETURNING *`,
      params
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Savings goal not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating savings goal:', err.message);
    res.status(500).json({ error: 'Failed to update savings goal' });
  }
}

// DELETE /api/savings/:id
export async function deleteSavingsGoal(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM savings_goals WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Savings goal not found' });
    res.json({ message: 'Savings goal deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting savings goal:', err.message);
    res.status(500).json({ error: 'Failed to delete savings goal' });
  }
}

// POST /api/savings/:id/contribute
export async function contributeSavings(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { amount } = req.body;
    const result = await pool.query(
      `UPDATE savings_goals SET current_amount = current_amount + $1,
        is_completed = CASE WHEN current_amount + $1 >= target_amount THEN true ELSE false END,
        updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING *`,
      [amount, id, userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Savings goal not found' });
    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error contributing to savings goal:', err.message);
    res.status(500).json({ error: 'Failed to contribute to savings goal' });
  }
}
