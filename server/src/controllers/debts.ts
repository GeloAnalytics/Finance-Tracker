import { Request, Response } from 'express';
import pool from '../db/connection';
import { calculatePayoff } from '../services/payoff';
import { userIdOf } from '../utils/user';
import { getToday } from '../utils/dates';
import { withTransaction } from '../utils/db';
import { categoryForGroup, ensureUserCategories } from '../services/categories';

// GET /api/debts
export async function getDebts(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { active } = req.query;

    let query = 'SELECT * FROM debts WHERE user_id = $1';
    const params: any[] = [userId];

    if (active !== undefined) {
      query += ` AND is_active = $${params.length + 1}`;
      params.push(active === 'true');
    }

    query += ' ORDER BY created_at DESC';
    const result = await pool.query(query, params);

    const totalDebt = result.rows
      .filter((d: any) => d.is_active)
      .reduce((sum: number, d: any) => sum + parseFloat(d.current_balance), 0);

    res.json({
      data: result.rows,
      total_debt: totalDebt,
      count: result.rows.length,
    });
  } catch (err: any) {
    console.error('Error fetching debts:', err.message);
    res.status(500).json({ error: 'Failed to fetch debts' });
  }
}

// POST /api/debts
export async function createDebt(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { name, total_amount, current_balance, interest_rate, minimum_payment, due_date } = req.body;

    const result = await pool.query(
      `INSERT INTO debts (user_id, name, total_amount, current_balance, interest_rate, minimum_payment, due_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, name, total_amount, current_balance, interest_rate, minimum_payment, due_date ?? null]
    );

    res.status(201).json(result.rows[0]);
  } catch (err: any) {
    console.error('Error creating debt:', err.message);
    res.status(500).json({ error: 'Failed to create debt' });
  }
}

// PUT /api/debts/:id
export async function updateDebt(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { name, total_amount, current_balance, interest_rate, minimum_payment, due_date, is_active } = req.body;

    // Dynamic SET clause so partial updates work and nullable fields (due_date) can be cleared
    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    let idx = 1;

    if (name !== undefined) { setClauses.push(`name = $${idx++}`); params.push(name); }
    if (total_amount !== undefined) { setClauses.push(`total_amount = $${idx++}`); params.push(total_amount); }
    if (current_balance !== undefined) { setClauses.push(`current_balance = $${idx++}`); params.push(current_balance); }
    if (interest_rate !== undefined) { setClauses.push(`interest_rate = $${idx++}`); params.push(interest_rate); }
    if (minimum_payment !== undefined) { setClauses.push(`minimum_payment = $${idx++}`); params.push(minimum_payment); }
    if (due_date !== undefined) { setClauses.push(`due_date = $${idx++}`); params.push(due_date ?? null); }
    if (is_active !== undefined) { setClauses.push(`is_active = $${idx++}`); params.push(is_active); }

    params.push(id);
    const whereClause = `AND user_id = $${idx + 1}`;
    params.push(userId);

    const result = await pool.query(
      `UPDATE debts SET ${setClauses.join(', ')} WHERE id = $${idx} ${whereClause} RETURNING *`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Debt not found' });
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    console.error('Error updating debt:', err.message);
    res.status(500).json({ error: 'Failed to update debt' });
  }
}

// DELETE /api/debts/:id
export async function deleteDebt(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM debts WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Debt not found' });
    }
    res.json({ message: 'Debt deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting debt:', err.message);
    res.status(500).json({ error: 'Failed to delete debt' });
  }
}

// POST /api/debts/:id/pay: lower the balance and record the payment as an expense.
export async function payDebt(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const { date, wallet_id, category_id, description } = req.body;
    const amount = Math.round(req.body.amount * 100) / 100;
    if (amount <= 0) return res.status(400).json({ error: 'Amount must be at least 0.01' });
    await ensureUserCategories(userId);

    const outcome = await withTransaction(async client => {
      const found = await client.query('SELECT * FROM debts WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, userId]);
      const debt = found.rows[0];
      if (!debt) return { status: 404, body: { error: 'Debt not found' } };
      // Paying more than is owed would leave money that no balance accounts for.
      if (amount > Number(debt.current_balance)) {
        return { status: 400, body: { error: 'That is more than the balance left on this debt' } };
      }
      const updated = await client.query(
        `UPDATE debts SET current_balance = current_balance - $1, is_active = (current_balance - $1 > 0), updated_at = NOW()
          WHERE id = $2 RETURNING *`,
        [amount, debt.id]
      );
      const categoryId = category_id || await categoryForGroup(client, userId, 'debt_payments', 'Debt Payment', '💳');
      const transaction = await client.query(
        `INSERT INTO transactions (user_id, type, amount, category_id, description, date, debt_id, wallet_id)
         VALUES ($1, 'expense', $2, $3, $4, $5, $6, $7) RETURNING *`,
        [userId, amount, categoryId, description || `Debt payment: ${debt.name}`, date || getToday(req), debt.id, wallet_id ?? null]
      );
      return { status: 201, body: { debt: updated.rows[0], transaction: transaction.rows[0] } };
    });

    res.status(outcome.status).json(outcome.body);
  } catch (err: any) {
    console.error('Error recording debt payment:', err.message);
    res.status(500).json({ error: 'Failed to record the payment' });
  }
}

// GET /api/debts/payoff?method=snowball|avalanche&extra_payment=
export async function getPayoffPlan(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const method = (req.query.method as string) || 'snowball';
    if (method !== 'snowball' && method !== 'avalanche') {
      return res.status(400).json({ error: 'Method must be snowball or avalanche' });
    }
    const extraPayment = parseFloat(req.query.extra_payment as string) || 0;
    if (!Number.isFinite(extraPayment) || extraPayment < 0) {
      return res.status(400).json({ error: 'Extra payment must be a non-negative number' });
    }

    const debtsResult = await pool.query(
      'SELECT * FROM debts WHERE user_id = $1 AND is_active = true AND current_balance > 0 ORDER BY id',
      [userId]);

    const plan = calculatePayoff(
      debtsResult.rows.map((d: any) => ({
        name: d.name,
        balance: parseFloat(d.current_balance),
        annualRate: parseFloat(d.interest_rate),
        minPayment: parseFloat(d.minimum_payment),
      })),
      method,
      extraPayment,
    );

    res.json(plan);
  } catch (err: any) {
    console.error('Error calculating payoff:', err.message);
    res.status(500).json({ error: 'Failed to calculate payoff plan' });
  }
}
