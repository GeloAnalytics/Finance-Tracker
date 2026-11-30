import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday } from '../utils/dates';

// GET /api/bills?item_type=bill|to_buy&status=pending|completed
export async function getBills(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const { item_type, status } = req.query;

    let query = `
      SELECT b.*, c.name as category_name, c.icon as category_icon
      FROM bills_and_items b
      LEFT JOIN categories c ON b.category_id = c.id
      WHERE b.user_id = $1
    `;
    const params: any[] = [userId];
    let paramIdx = 2;

    if (item_type && (item_type === 'bill' || item_type === 'to_buy')) {
      query += ` AND b.item_type = $${paramIdx++}`;
      params.push(item_type);
    }

    if (status && (status === 'pending' || status === 'completed')) {
      query += ` AND b.status = $${paramIdx++}`;
      params.push(status);
    }

    query += ' ORDER BY b.status ASC, b.due_date ASC NULLS LAST, b.created_at DESC';

    const result = await pool.query(query, params);

    // Compute totals
    const totalsQuery = await pool.query(`
      SELECT 
        item_type,
        COALESCE(SUM(amount), 0) as total
      FROM bills_and_items
      WHERE user_id = $1 AND status = 'pending'
      GROUP BY item_type
    `, [userId]);

    let totalPendingBills = 0;
    let totalPendingToBuy = 0;

    totalsQuery.rows.forEach((r: any) => {
      if (r.item_type === 'bill') totalPendingBills = parseFloat(r.total);
      if (r.item_type === 'to_buy') totalPendingToBuy = parseFloat(r.total);
    });

    res.json({
      data: result.rows,
      total_pending_bills: totalPendingBills,
      total_pending_to_buy: totalPendingToBuy,
    });
  } catch (err: any) {
    console.error('Error fetching bills & to-buy items:', err.message);
    res.status(500).json({ error: 'Failed to fetch bills & items' });
  }
}

// POST /api/bills
export async function createBill(req: Request, res: Response) {
  try {
    const userId = req.user!.id;
    const { item_type, name, amount, due_date, category_id, notes } = req.body;

    if (!item_type || (item_type !== 'bill' && item_type !== 'to_buy')) {
      return res.status(400).json({ error: "Item type must be either 'bill' or 'to_buy'" });
    }
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Item name is required' });
    }
    if (typeof amount !== 'number' && typeof amount !== 'string') {
      return res.status(400).json({ error: 'Valid amount is required' });
    }

    const numericAmount = parseFloat(amount as string);
    if (isNaN(numericAmount) || numericAmount < 0) {
      return res.status(400).json({ error: 'Amount must be a non-negative number' });
    }

    const result = await pool.query(
      `INSERT INTO bills_and_items (user_id, item_type, name, amount, due_date, category_id, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [userId, item_type, name.trim(), numericAmount, due_date || null, category_id || null, notes || null]
    );

    const full = await pool.query(
      `SELECT b.*, c.name as category_name, c.icon as category_icon
       FROM bills_and_items b LEFT JOIN categories c ON b.category_id = c.id
       WHERE b.id = $1`,
      [result.rows[0].id]
    );

    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    console.error('Error creating bill / item:', err.message);
    res.status(500).json({ error: 'Failed to create item' });
  }
}

// Reopens an item and deletes the expense its payment created, atomically.
async function reopenAndRemovePayment(userId: number, id: string, updateSql: string, params: any[]) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const linked = await client.query(
      'SELECT paid_transaction_id FROM bills_and_items WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    const result = await client.query(updateSql, params);
    const transactionId = linked.rows[0]?.paid_transaction_id;
    if (transactionId) {
      await client.query('DELETE FROM transactions WHERE id = $1 AND user_id = $2', [transactionId, userId]);
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// PUT /api/bills/:id
export async function updateBill(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const { id } = req.params;
    const { item_type, name, amount, due_date, category_id, status, notes, remove_payment } = req.body;

    // Dynamic SET clause so partial updates work and nullable fields (due_date, notes) can be cleared
    const setClauses: string[] = ['updated_at = NOW()'];
    const params: any[] = [];
    let idx = 1;

    if (item_type !== undefined) { setClauses.push(`item_type = $${idx++}`); params.push(item_type); }
    if (name !== undefined) { setClauses.push(`name = $${idx++}`); params.push(name); }
    if (amount !== undefined) { setClauses.push(`amount = $${idx++}`); params.push(amount); }
    if (due_date !== undefined) { setClauses.push(`due_date = $${idx++}`); params.push(due_date ?? null); }
    if (category_id !== undefined) { setClauses.push(`category_id = $${idx++}`); params.push(category_id ?? null); }
    if (status !== undefined) { setClauses.push(`status = $${idx++}`); params.push(status); }
    if (status === 'pending') setClauses.push('paid_transaction_id = NULL');
    if (notes !== undefined) { setClauses.push(`notes = $${idx++}`); params.push(notes ?? null); }

    params.push(id);
    const whereClause = userId ? `AND user_id = $${idx + 1}` : '';
    if (userId) params.push(userId);

    const updateSql = `UPDATE bills_and_items SET ${setClauses.join(', ')} WHERE id = $${idx} ${whereClause} RETURNING *`;
    const result = status === 'pending' && remove_payment === true
      ? await reopenAndRemovePayment(userId!, id, updateSql, params)
      : await pool.query(updateSql, params);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    const full = await pool.query(
      `SELECT b.*, c.name as category_name, c.icon as category_icon
       FROM bills_and_items b LEFT JOIN categories c ON b.category_id = c.id
       WHERE b.id = $1`,
      [id]
    );

    res.json(full.rows[0]);
  } catch (err: any) {
    console.error('Error updating bill / item:', err.message);
    res.status(500).json({ error: 'Failed to update item' });
  }
}

// DELETE /api/bills/:id
export async function deleteBill(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    const { id } = req.params;
    const query = userId
      ? 'DELETE FROM bills_and_items WHERE id = $1 AND user_id = $2 RETURNING id'
      : 'DELETE FROM bills_and_items WHERE id = $1 RETURNING id';
    const params = userId ? [id, userId] : [id];

    const result = await pool.query(query, params);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    res.json({ message: 'Item deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting bill / item:', err.message);
    res.status(500).json({ error: 'Failed to delete item' });
  }
}

// POST /api/bills/:id/pay-or-buy (Mark completed & optional expense transaction creation)
export async function payOrBuyItem(req: Request, res: Response) {
  const userId = req.user!.id;
  const { id } = req.params;
  const { create_transaction } = req.body;

  let client;
  try {
    client = await pool.connect();
    // Marking the item and recording the expense must succeed or fail together.
    await client.query('BEGIN');

    // Only a pending item can create a payment transaction.  Besides making
    // the action idempotent, this prevents a double-click/retry from recording
    // the same bill twice.
    const itemRes = await client.query(
      `UPDATE bills_and_items SET status = 'completed', updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING *`,
      [id, userId]
    );

    if (itemRes.rows.length === 0) {
      const existing = await client.query('SELECT status FROM bills_and_items WHERE id = $1 AND user_id = $2', [id, userId]);
      await client.query('ROLLBACK');
      return res.status(existing.rows.length ? 409 : 404).json({ error: existing.rows.length ? 'Item has already been completed' : 'Item not found' });
    }

    const item = itemRes.rows[0];
    let createdTx = null;

    // A zero-value item has nothing to record (transactions require amount > 0).
    if (create_transaction !== false && Number(item.amount) > 0) {
      const desc = item.item_type === 'bill' ? `Paid Bill: ${item.name}` : `Purchased Item: ${item.name}`;
      const txRes = await client.query(
        `INSERT INTO transactions (user_id, type, amount, category_id, description, date)
         VALUES ($1, 'expense', $2, $3, $4, $5) RETURNING *`,
        [userId, item.amount, item.category_id || null, desc, getToday(req)]
      );
      createdTx = txRes.rows[0];
      await client.query('UPDATE bills_and_items SET paid_transaction_id = $1 WHERE id = $2', [createdTx.id, item.id]);
    }

    const fullItem = await client.query(
      `SELECT b.*, c.name as category_name, c.icon as category_icon
       FROM bills_and_items b LEFT JOIN categories c ON b.category_id = c.id
       WHERE b.id = $1`,
      [id]
    );
    await client.query('COMMIT');

    res.json({
      item: fullItem.rows[0],
      transaction: createdTx,
    });
  } catch (err: any) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Error completing bill / purchase:', err.message);
    res.status(500).json({ error: 'Failed to process item completion' });
  } finally {
    client?.release();
  }
}
