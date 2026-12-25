import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { ensureUserCategories } from '../services/categories';
import { loadCategoryStates, loadSchedule, LIMIT_DATE } from '../services/reserved';
import { joinChoice, periodAt, periodIndex, periodNumber, scheduledPayday } from '../services/budget-math';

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

/** The pay period around a date, today when none is given. */
async function periodFor(req: Request, userId: number, date: unknown) {
  const schedule = await loadSchedule(userId);
  const { paydays, paidOn, joined } = schedule;
  const day = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date))
    ? date : getToday(req);
  const index = periodIndex(day, paydays, paidOn, joined);
  // Limits are filed under the scheduled payday: it stays inside the period
  // however early the pay turns out to arrive.
  return { schedule, day, period: periodNumber(index, paydays, paidOn, joined), filedOn: scheduledPayday(index, paydays) };
}

// GET /api/budgets?date=  (any day in the wanted pay period)
export async function getBudgets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { schedule, day, period } = await periodFor(req, userId, req.query.date);

    // Get user custom or default allocations
    const allocations = await fetchUserAllocations(userId);

    // Each category's limit, what carried over to it, and what was spent.
    const states = await loadCategoryStates(userId, schedule, day);
    const details = await pool.query(
      `SELECT DISTINCT ON (c.budget_group, c.name, c.id)
              c.id AS category_id, c.name AS category_name, c.icon AS category_icon, c.budget_group, b.id
         FROM categories c
         LEFT JOIN budgets b ON b.category_id = c.id AND b.user_id = $3
          AND make_date(b.year, b.month, b.start_day) BETWEEN $1::date AND $2::date
        WHERE c.id = ANY($4::int[])
        ORDER BY c.budget_group, c.name, c.id, b.year DESC, b.month DESC, b.start_day DESC`,
      [period.start, period.end, userId, states.map(s => s.category_id)]
    );
    const rows = details.rows.map((d: any) => {
      const state = states.find(s => s.category_id === d.category_id)!;
      return { ...d, amount: state.amount, carried: state.carried, spent: state.spent, rollover: state.rollover };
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
      period: { ...period, paydays: schedule.paydays },
      join: joinChoice(day, schedule.paydays, schedule.paidOn, schedule.joined),
      total_budget: totalBudget,
      allocations,
      groups: groupsSummary,
    });
  } catch (err: any) {
    console.error('Error fetching budgets:', err.message);
    res.status(500).json({ error: 'Failed to fetch budgets' });
  }
}

/** The limit a category already has within a period, if any. */
async function limitIn(userId: number, categoryId: number, period: { start: string; end: string }) {
  const result = await pool.query(
    `SELECT id FROM budgets
      WHERE user_id = $1 AND category_id = $2 AND ${LIMIT_DATE} BETWEEN $3::date AND $4::date
      ORDER BY ${LIMIT_DATE} DESC LIMIT 1`,
    [userId, categoryId, period.start, period.end]
  );
  return result.rows[0]?.id as number | undefined;
}

/**
 * Sets a category's limit for a pay period: changes the one it has, or files a
 * new one under `filedOn`. A null rollover leaves that choice as it is.
 */
export async function saveLimit(
  userId: number, categoryId: number, amount: number,
  period: { start: string; end: string }, filedOn: string, rollover: boolean | null,
): Promise<number> {
  const existing = await limitIn(userId, categoryId, period);
  const [year, month, startDay] = filedOn.split('-').map(Number);

  const result = existing
    ? await pool.query(
      `UPDATE budgets SET amount = $3, rollover = COALESCE($4::boolean, rollover), updated_at = NOW()
        WHERE id = $1 AND user_id = $2 RETURNING id`,
      [existing, userId, amount, rollover])
    : await pool.query(
      `INSERT INTO budgets (user_id, category_id, amount, month, year, start_day, rollover)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::boolean, FALSE))
       ON CONFLICT (user_id, category_id, year, month, start_day)
       DO UPDATE SET amount = $3, rollover = COALESCE($7::boolean, budgets.rollover), updated_at = NOW()
       RETURNING id`,
      [userId, categoryId, amount, month, year, startDay, rollover]);
  return result.rows[0].id;
}

// POST /api/budgets: set a category's limit for the pay period around `date`.
export async function createBudget(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { category_id, amount, date, rollover } = req.body;
    const { period, filedOn } = await periodFor(req, userId, date);
    const id = await saveLimit(userId, category_id, amount, period, filedOn, rollover ?? null);

    const full = await pool.query(`
      SELECT b.*, c.name as category_name, c.icon as category_icon, c.budget_group
      FROM budgets b JOIN categories c ON b.category_id = c.id
      WHERE b.id = $1
    `, [id]);

    res.status(201).json(full.rows[0]);
  } catch (err: any) {
    console.error('Error creating budget:', err.message);
    res.status(500).json({ error: 'Failed to create budget' });
  }
}

// POST /api/budgets/copy: give a pay period the limits of the latest earlier
// one that has any. Limits already set for the period are kept.
export async function copyBudgets(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { schedule, period, filedOn } = await periodFor(req, userId, req.body.date);
    const latest = await pool.query(
      `SELECT TO_CHAR(MAX(${LIMIT_DATE}), 'YYYY-MM-DD') AS date FROM budgets
        WHERE user_id = $1 AND ${LIMIT_DATE} < $2::date`,
      [userId, period.start]
    );
    if (!latest.rows[0]?.date) return res.json({ copied: 0 });
    const from = periodAt(latest.rows[0].date, schedule.paydays, schedule.paidOn, schedule.joined);
    const [year, month, startDay] = filedOn.split('-').map(Number);

    const result = await pool.query(
      `INSERT INTO budgets (user_id, category_id, amount, month, year, start_day, rollover)
       SELECT DISTINCT ON (category_id) user_id, category_id, amount, $2::int, $3::int, $4::int, rollover FROM budgets b
        WHERE user_id = $1 AND ${LIMIT_DATE} BETWEEN $5::date AND $6::date
          AND NOT EXISTS (SELECT 1 FROM budgets x WHERE x.user_id = b.user_id AND x.category_id = b.category_id
                AND make_date(x.year, x.month, x.start_day) BETWEEN $7::date AND $8::date)
        ORDER BY category_id, year DESC, month DESC, start_day DESC
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [userId, month, year, startDay, from.start, from.end, period.start, period.end]
    );
    res.json({ copied: result.rows.length });
  } catch (err: any) {
    console.error('Error copying budgets:', err.message);
    res.status(500).json({ error: 'Failed to copy the limits' });
  }
}

// PUT /api/budgets/join: join the pay period around `date` with the next one,
// or split a joined one. Limits and entries stay as they are.
export async function joinPeriods(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const { date, joined } = req.body;
    const { schedule, day } = await periodFor(req, userId, date);
    const choice = joinChoice(day, schedule.paydays, schedule.paidOn, schedule.joined);
    if (!choice) return res.status(409).json({ error: 'This period cannot be joined with the next one' });
    if (choice.joined !== joined) {
      await pool.query(
        `UPDATE users SET joined_paydays = ${joined ? 'array_append(array_remove(joined_paydays, $2::date), $2::date)' : 'array_remove(joined_paydays, $2::date)'},
                updated_at = NOW() WHERE id = $1`,
        [userId, choice.payday]
      );
    }
    res.json({ joined });
  } catch (err: any) {
    console.error('Error joining pay periods:', err.message);
    res.status(500).json({ error: 'Could not change the pay periods' });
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
