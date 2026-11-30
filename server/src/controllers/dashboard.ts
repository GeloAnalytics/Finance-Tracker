import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday, monthYearOf } from '../utils/dates';
import { calculateHealth, HEALTH_WINDOW_DAYS } from '../services/health';
import { userIdOf } from '../utils/user';

const CHART_COLORS = ['#7c5cfc','#34d399','#f59e0b','#ef4444','#3b82f6','#ec4899','#8b5cf6','#14b8a6','#f97316','#6366f1','#a855f7','#06b6d4'];

// Money filed under a savings category is set aside, not spent.
const KIND = `CASE WHEN t.type = 'expense' AND c.budget_group = 'savings' THEN 'saved' ELSE t.type END`;
const FROM_TRANSACTIONS = 'FROM transactions t LEFT JOIN categories c ON c.id = t.category_id';

type Totals = { income: number; expense: number; saved: number };

function toTotals(rows: any[]): Totals {
  const totals: Totals = { income: 0, expense: 0, saved: 0 };
  rows.forEach((r: any) => { totals[r.kind as keyof Totals] = parseFloat(r.total); });
  return totals;
}

export async function getDashboardSummary(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const today = getToday(req);
    const { month, year } = monthYearOf(today);

    const allTime = toTotals((await pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS} WHERE t.user_id = $1 GROUP BY 1
    `, [userId])).rows);

    const thisMonth = toTotals((await pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE EXTRACT(MONTH FROM t.date) = $1 AND EXTRACT(YEAR FROM t.date) = $2 AND t.user_id = $3
      GROUP BY 1
    `, [month, year, userId])).rows);

    // A calendar month is useful for reporting, but it is not always the
    // money available for the next budget.  For example, a salary received on
    // September 30 is commonly used to fund October.  Keep this separate from
    // `monthly_income` so neither view is misleading.
    const rollingIncome = await pool.query(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM transactions
      WHERE type = 'income' AND date >= $2::date - 30 AND date <= $2::date
        AND user_id = $1
    `, [userId, today]);
    const budgetIncome = parseFloat(rollingIncome.rows[0].total);

    // Spending by category (this month)
    const byCat = await pool.query(`
      SELECT c.name, c.icon, COALESCE(SUM(t.amount), 0) as amount
      FROM transactions t JOIN categories c ON t.category_id = c.id
      WHERE t.type = 'expense' AND c.budget_group IS DISTINCT FROM 'savings'
        AND EXTRACT(MONTH FROM t.date) = $1 AND EXTRACT(YEAR FROM t.date) = $2 AND t.user_id = $3
      GROUP BY c.name, c.icon ORDER BY amount DESC LIMIT 10
    `, [month, year, userId]);
    const spendingByCategory = byCat.rows.map((r: any, i: number) => ({
      name: r.name, icon: r.icon, amount: parseFloat(r.amount), color: CHART_COLORS[i % CHART_COLORS.length],
    }));

    // Monthly trend (last 6 months)
    const trend = await pool.query(`
      SELECT TO_CHAR(t.date, 'YYYY-MM') AS month, ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE t.date >= date_trunc('month', $2::date) - INTERVAL '5 months' AND t.user_id = $1
      GROUP BY 1, 2 ORDER BY 1
    `, [userId, today]);
    const trendMap: Record<string, { income: number; expenses: number; saved: number }> = {};
    trend.rows.forEach((r: any) => {
      if (!trendMap[r.month]) trendMap[r.month] = { income: 0, expenses: 0, saved: 0 };
      const key = r.kind === 'expense' ? 'expenses' : r.kind as 'income' | 'saved';
      trendMap[r.month][key] = parseFloat(r.total);
    });
    const monthlyTrend = Object.entries(trendMap).map(([m, v]) => ({ month: m, ...v }));

    // Recent transactions
    const recent = await pool.query(`
      SELECT t.*, c.name as category_name, c.icon as category_icon
      FROM transactions t LEFT JOIN categories c ON t.category_id = c.id
      WHERE t.user_id = $1
      ORDER BY t.date DESC, t.created_at DESC LIMIT 5
    `, [userId]);

    // Active debts total
    const debtTotal = await pool.query(`
      SELECT COALESCE(SUM(current_balance), 0) AS total,
        COALESCE(SUM(CASE
          WHEN current_balance <= 0 THEN 0
          WHEN minimum_payment > 0 THEN LEAST(minimum_payment, current_balance)
          ELSE current_balance * 0.05
        END), 0) AS monthly_payments
      FROM debts WHERE is_active = true AND user_id = $1
    `, [userId]);
    // Savings progress
    const savingsTotal = await pool.query(
      'SELECT COALESCE(SUM(current_amount), 0) as saved, COALESCE(SUM(target_amount), 0) as target FROM savings_goals WHERE user_id = $1',
      [userId]);

    // Pending bills are commitments, not expenses yet.  Surface them beside
    // cash activity without adding them to balances or expense totals (which
    // would double-count them once paid).
    const pendingBills = await pool.query(`
      SELECT b.id, b.name, b.amount, b.due_date, c.name AS category_name, c.icon AS category_icon
      FROM bills_and_items b
      LEFT JOIN categories c ON c.id = b.category_id
      WHERE b.status = 'pending' AND b.item_type = 'bill' AND b.user_id = $1
      ORDER BY b.due_date ASC NULLS LAST, b.created_at ASC
      LIMIT 5
    `, [userId]);
    const pendingBillsTotal = await pool.query(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE due_date < $2::date)::int AS overdue
      FROM bills_and_items
      WHERE status = 'pending' AND item_type = 'bill' AND user_id = $1
    `, [userId, today]);

    const recentWindow = await pool.query(`
      SELECT
        COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'income'), 0) AS income,
        COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'expense' AND c.budget_group IS DISTINCT FROM 'savings'), 0) AS spending,
        COALESCE($2::date - MIN(t.date) + 1, 0)::int AS span_days
      ${FROM_TRANSACTIONS}
      WHERE t.user_id = $1 AND t.date > $2::date - ${HEALTH_WINDOW_DAYS} AND t.date <= $2::date
    `, [userId, today]);

    const goalsSaved = parseFloat(savingsTotal.rows[0].saved);
    const health = calculateHealth({
      income: parseFloat(recentWindow.rows[0].income),
      spending: parseFloat(recentWindow.rows[0].spending),
      spanDays: Number(recentWindow.rows[0].span_days),
      debtPayments: parseFloat(debtTotal.rows[0].monthly_payments),
      overdueBills: pendingBillsTotal.rows[0].overdue,
      // Goals may hold money from before tracking began; take the larger figure
      // so the same pesos are not counted twice.
      cushion: Math.max(allTime.income - allTime.expense, goalsSaved),
    });

    res.json({
      total_balance: allTime.income - allTime.expense - allTime.saved,
      total_income: allTime.income,
      total_expenses: allTime.expense,
      total_saved: allTime.saved,
      monthly_income: thisMonth.income,
      budget_income: budgetIncome,
      monthly_expenses: thisMonth.expense,
      monthly_saved: thisMonth.saved,
      pending_bills_total: parseFloat(pendingBillsTotal.rows[0].total),
      pending_bills_count: pendingBillsTotal.rows[0].count,
      upcoming_bills: pendingBills.rows.map((bill: any) => ({ ...bill, amount: parseFloat(bill.amount) })),
      health_score: health.score,
      health_factors: health.factors,
      spending_by_category: spendingByCategory,
      monthly_trend: monthlyTrend,
      recent_transactions: recent.rows,
      active_debts_total: parseFloat(debtTotal.rows[0].total),
      savings_progress: parseFloat(savingsTotal.rows[0].target) > 0
        ? Math.round((goalsSaved / parseFloat(savingsTotal.rows[0].target)) * 100)
        : 0,
    });
  } catch (err: any) {
    console.error('Error fetching dashboard:', err.message);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
}

// GET /api/categories
export async function getCategories(req: Request, res: Response) {
  try {
    const { type } = req.query;
    let query = 'SELECT * FROM categories';
    const params: any[] = [];
    if (type) { query += ' WHERE type = $1 OR type = \'both\''; params.push(type); }
    query += ' ORDER BY budget_group NULLS FIRST, name';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err: any) {
    console.error('Error fetching categories:', err.message);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
}
