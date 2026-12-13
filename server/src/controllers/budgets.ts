import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday, monthYearOf } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { ensureUserCategories } from '../services/categories';
import { loadCategoryStates } from '../services/reserved';

export const ALLOWED_BUDGET_GROUPS = ['needs', 'wants', 'tithes', 'savings', 'debt_payments'] as const;

export interface AllocationItem {
  group_key: typeof ALLOWED_BUDGET_GROUPS[number];
  percentage: number;
}

export const DEFAULT_ALLOCATIONS: AllocationItem[] = [
  { group_key: 'needs', percentage: 50 },
  { group_key: 'wants', percentage: 30 },
  { group_key: 'savings', percentage: 20 },
];

// Categories in these groups still count somewhere when the user has not
// allocated a separate group for them.
const GROUP_FALLBACK: Record<string, string> = { debt_payments: 'savings', tithes: 'wants' };

export async function fetchUserAllocations(userId: number): Promise<AllocationItem[]> {
  try {
    const res = await pool.query(
      'SELECT group_key, percentage FROM user_budget_allocations WHERE user_id = $1 ORDER BY id ASC',
      [userId]
    );
    if (res?.rows?.length > 0) {
      return res.rows.map((r: any) => ({
        group_key: r.group_key,
        percentage: parseFloat(r.percentage),
      }));
    }
  } catch (err: any) {
    console.error('Error reading user budget allocations:', err.message);
  }
  return DEFAULT_ALLOCATIONS;
}

// GET /api/budgets/allocation
export async function getAllocation(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const allocations = await fetchUserAllocations(userId);
    res.json({ allocations });
  } catch (err: any) {
    console.error('Error fetching budget allocation:', err.message);
    res.status(500).json({ error: 'Failed to fetch budget allocations' });
  }
}

// PUT /api/budgets/allocation
export async function updateAllocation(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);

    const { allocations } = req.body;
    if (!Array.isArray(allocations)) {
      return res.status(400).json({ error: 'Allocations must be an array' });
    }

    if (allocations.length < 3 || allocations.length > 5) {
      return res.status(400).json({ error: 'You must select between 3 and 5 budget groups' });
    }

    const seenGroups = new Set<string>();
    let totalPercentage = 0;

    for (const item of allocations) {
      if (!item?.group_key || !ALLOWED_BUDGET_GROUPS.includes(item.group_key)) {
        return res.status(400).json({ error: `Invalid budget group: ${item.group_key}` });
      }
      if (seenGroups.has(item.group_key)) {
        return res.status(400).json({ error: `Duplicate budget group: ${item.group_key}` });
      }
      seenGroups.add(item.group_key);

      const pct = parseFloat(item.percentage);
      if (isNaN(pct) || pct <= 0) {
        return res.status(400).json({ error: `Percentage for ${item.group_key} must be greater than 0` });
      }
      totalPercentage += pct;
    }

    if (Math.abs(totalPercentage - 100) > 0.01) {
      return res.status(400).json({ error: `Total percentage must equal 100% (currently ${totalPercentage}%)` });
    }

    // Save allocations to DB inside transaction
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM user_budget_allocations WHERE user_id = $1', [userId]);

      for (const item of allocations) {
        await client.query(
          'INSERT INTO user_budget_allocations (user_id, group_key, percentage) VALUES ($1, $2, $3)',
          [userId, item.group_key, parseFloat(item.percentage)]
        );
      }
      await client.query('COMMIT');
    } catch (e: any) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const updated = await fetchUserAllocations(userId);
    res.json({ ok: true, allocations: updated });
  } catch (err: any) {
    console.error('Error updating budget allocations:', err.message);
    res.status(500).json({ error: 'Failed to save budget allocations' });
  }
}

// GET /api/budgets?month=&year=
export async function getBudgets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const current = monthYearOf(getToday(req));
    const month = parseInt(req.query.month as string) || current.month;
    const year = parseInt(req.query.year as string) || current.year;

    // Get user custom or default allocations
    const allocations = await fetchUserAllocations(userId);

    // Each category's limit, what carried over to it, and what was spent.
    const states = await loadCategoryStates(userId, month, year);
    const details = await pool.query(
      `SELECT c.id AS category_id, c.name AS category_name, c.icon AS category_icon, c.budget_group, b.id
         FROM categories c
         LEFT JOIN budgets b ON b.category_id = c.id AND b.user_id = $3 AND b.month = $1 AND b.year = $2
        WHERE c.id = ANY($4::int[])
        ORDER BY c.budget_group, c.name`,
      [month, year, userId, states.map(s => s.category_id)]
    );
    const rows = details.rows.map((d: any) => {
      const state = states.find(s => s.category_id === d.category_id)!;
      return {
        ...d, month, year,
        amount: state.amount, carried: state.carried, spent: state.spent, rollover: state.rollover,
      };
    });

    const totalBudget = rows.reduce((sum: number, b: any) => sum + b.amount, 0);

    // Dynamic group rollups based on user allocations
    const groupsSummary: Record<string, { budget: number; spent: number; target_pct: number }> = {};

    allocations.forEach(alloc => {
      groupsSummary[alloc.group_key] = {
        budget: 0,
        spent: 0,
        target_pct: alloc.percentage,
      };
    });

    rows.forEach((b: any) => {
      let gKey = b.budget_group as string;
      if (gKey && !groupsSummary[gKey]) gKey = GROUP_FALLBACK[gKey];
      if (gKey && groupsSummary[gKey]) {
        groupsSummary[gKey].budget += parseFloat(b.amount);
        groupsSummary[gKey].spent += parseFloat(b.spent);
      }
    });

    res.json({
      data: rows,
      month,
      year,
      total_budget: totalBudget,
      allocations,
      groups: groupsSummary,
    });
  } catch (err: any) {
    console.error('Error fetching budgets:', err.message);
    res.status(500).json({ error: 'Failed to fetch budgets' });
  }
}

// POST /api/budgets
export async function createBudget(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { category_id, amount, month, year, rollover } = req.body;

    const result = await pool.query(`
      INSERT INTO budgets (user_id, category_id, amount, month, year, rollover)
      VALUES ($1, $2, $3, $4, $5, COALESCE($6::boolean, FALSE))
      ON CONFLICT (user_id, category_id, month, year)
      DO UPDATE SET amount = $3, rollover = COALESCE($6::boolean, budgets.rollover), updated_at = NOW()
      RETURNING *
    `, [userId, category_id, amount, month, year, rollover ?? null]);

    const full = await pool.query(`
      SELECT b.*, c.name as category_name, c.icon as category_icon, c.budget_group
      FROM budgets b JOIN categories c ON b.category_id = c.id
      WHERE b.id = $1
    `, [result.rows[0].id]);

    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    console.error('Error creating budget:', err.message);
    res.status(500).json({ error: 'Failed to create budget' });
  }
}

// POST /api/budgets/copy: give this month the limits of the latest earlier one.
// Limits already set for this month are kept.
export async function copyBudgets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { month, year } = req.body;
    const result = await pool.query(
      `INSERT INTO budgets (user_id, category_id, amount, month, year, rollover)
       SELECT user_id, category_id, amount, $2::int, $3::int, rollover FROM budgets
        WHERE user_id = $1 AND year * 12 + month =
          (SELECT MAX(year * 12 + month) FROM budgets WHERE user_id = $1 AND year * 12 + month < $3::int * 12 + $2::int)
       ON CONFLICT (user_id, category_id, month, year) DO NOTHING
       RETURNING id`,
      [userId, month, year]
    );
    res.json({ copied: result.rows.length });
  } catch (err: any) {
    console.error('Error copying budgets:', err.message);
    res.status(500).json({ error: 'Failed to copy the limits' });
  }
}

// DELETE /api/budgets/:id
export async function deleteBudget(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM budgets WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Budget not found' });
    }
    res.json({ message: 'Budget deleted', id: parseInt(id) });
  } catch (err: any) {
    console.error('Error deleting budget:', err.message);
    res.status(500).json({ error: 'Failed to delete budget' });
  }
}

// GET /api/budgets/suggest?income=
export async function suggestBudgets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const income = parseFloat(req.query.income as string) || 0;
    const allocations = await fetchUserAllocations(userId);

    const suggestion: Record<string, { amount: number; percentage: number; description: string }> = {};
    
    const descriptions: Record<string, string> = {
      needs: 'Essential expenses: rent, food, utilities, transport',
      wants: 'Non-essentials: dining out, entertainment, shopping',
      tithes: 'Tithes, church, giving, and charitable donations',
      savings: 'Savings, investments, and emergency fund',
      debt_payments: 'Debt payoff and credit card payments',
    };

    allocations.forEach(alloc => {
      suggestion[alloc.group_key] = {
        amount: Math.round((income * (alloc.percentage / 100)) * 100) / 100,
        percentage: alloc.percentage,
        description: descriptions[alloc.group_key] || '',
      };
    });

    await ensureUserCategories(userId);
    const categories = await pool.query(`
      SELECT id, name, icon, budget_group 
      FROM categories 
      WHERE type = 'expense' AND budget_group IS NOT NULL AND user_id = $1
      ORDER BY budget_group, name
    `, [userId]);

    res.json({
      total_income: income,
      allocations,
      suggestion,
      categories: categories.rows,
    });
  } catch (err: any) {
    console.error('Error suggesting budgets:', err.message);
    res.status(500).json({ error: 'Failed to generate suggestions' });
  }
}
