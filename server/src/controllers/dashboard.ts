import { Request, Response } from 'express';
import pool from '../db/connection';
import { getToday } from '../utils/dates';
import { buildInsights } from '../services/insights';
import { userIdOf } from '../utils/user';
import { loadReserved, loadSchedule, LIMIT_DATE } from '../services/reserved';
import { periodAt, periodIndex, periodNumber, periodStart } from '../services/budget-math';

const CHART_COLORS = ['#7c5cfc','#34d399','#f59e0b','#ef4444','#3b82f6','#ec4899','#8b5cf6','#14b8a6','#f97316','#6366f1','#a855f7','#06b6d4'];

// Money filed under a savings category is set aside, not spent; income filed
// there is that money coming back out, not new income.
const KIND = `CASE WHEN c.budget_group = 'savings' THEN CASE WHEN t.type = 'expense' THEN 'saved' ELSE 'withdrawn' END ELSE t.type END`;
const FROM_TRANSACTIONS = 'FROM transactions t LEFT JOIN categories c ON c.id = t.category_id';

type Totals = { income: number; expense: number; saved: number; withdrawn: number };

function toTotals(rows: any[]): Totals {
  const totals: Totals = { income: 0, expense: 0, saved: 0, withdrawn: 0 };
  rows.forEach((r: any) => { totals[r.kind as keyof Totals] = parseFloat(r.total); });
  return totals;
}

export async function getDashboardSummary(req: Request, res: Response) {
  try {
    const userId = userIdOf(req);
    const today = getToday(req);
    // The pay period today falls in; the calendar month when no paydays are set.
    // The `monthly_*` figures below cover it.
    const schedule = await loadSchedule(userId);
    const { paydays, paidOn } = schedule;
    const index = periodIndex(today, paydays, paidOn);
    const period = periodNumber(index, paydays, paidOn);

    const allTime = toTotals((await pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS} WHERE t.user_id = $1 GROUP BY 1
    `, [userId])).rows);

    const thisMonth = toTotals((await pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE t.date BETWEEN $1::date AND $2::date AND t.user_id = $3
      GROUP BY 1
    `, [period.start, period.end, userId])).rows);

    // The money the next budget can draw on. Paid by the calendar, a salary
    // received on the 30th usually funds the following month, so look back 30
    // days; with paydays set it is simply this period's income.
    const rollingIncome = await pool.query(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM transactions
      WHERE type = 'income' AND date >= $2::date - 30 AND date <= $2::date
        AND savings_goal_id IS NULL AND user_id = $1
    `, [userId, today]);
    const budgetIncome = paydays.length ? thisMonth.income : parseFloat(rollingIncome.rows[0].total);

    // The last six periods.
    const trend = await pool.query(`
      SELECT TO_CHAR(t.date, 'YYYY-MM-DD') AS date, ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE t.date >= $2::date AND t.user_id = $1
      GROUP BY 1, 2 ORDER BY 1
    `, [userId, periodStart(index - 5, paydays, paidOn)]);
    const trendMap: Record<string, { income: number; expenses: number; saved: number }> = {};
    trend.rows.forEach((r: any) => {
      const { start } = periodAt(r.date, paydays, paidOn);
      const bucket = trendMap[start] ?? (trendMap[start] = { income: 0, expenses: 0, saved: 0 });
      const total = parseFloat(r.total);
      if (r.kind === 'withdrawn') bucket.saved -= total;
      else if (r.kind === 'saved') bucket.saved += total;
      else bucket[r.kind === 'expense' ? 'expenses' : 'income'] += total;
    });
    const monthlyTrend = Object.entries(trendMap).map(([start, v]) => ({ start, ...v }));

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
      SELECT COALESCE(SUM(amount * COALESCE(repeat_left, 1)), 0) AS total, COUNT(*)::int AS count,
        COUNT(*) FILTER (WHERE due_date < $2::date)::int AS overdue
      FROM bills_and_items
      WHERE status = 'pending' AND item_type = 'bill' AND user_id = $1
    `, [userId, today]);

    const goalsSaved = parseFloat(savingsTotal.rows[0].saved);
    // Money that was in the wallets before anything was recorded.
    const opening = Number((await pool.query(
      'SELECT COALESCE(SUM(opening_balance), 0) AS total FROM wallets WHERE user_id = $1', [userId])).rows[0].total);
    const saved = allTime.saved - allTime.withdrawn;
    const balance = opening + allTime.income - allTime.expense - saved;
    const reserved = await loadReserved(userId, today, schedule);
    // Debts with a due day, and whether this month's payment is recorded.
    const dueDebts = await pool.query(
      `SELECT d.id, d.name, d.due_date AS due_day, d.minimum_payment,
          EXISTS (SELECT 1 FROM transactions t WHERE t.debt_id = d.id AND t.type = 'expense'
            AND date_trunc('month', t.date) = date_trunc('month', $2::date)) AS paid_this_month
         FROM debts d
        WHERE d.user_id = $1 AND d.is_active = true AND d.current_balance > 0 AND d.due_date IS NOT NULL`,
      [userId, today]
    );
    // Everything the two Overview views are worked out from.
    const moneyRows = await pool.query(`
      SELECT TO_CHAR(t.date, 'YYYY-MM-DD') AS date, t.type, t.category_id, c.name, c.icon, c.budget_group,
             (t.reserve_id IS NOT NULL) AS from_reserve, SUM(t.amount) AS amount
      ${FROM_TRANSACTIONS} WHERE t.user_id = $1
      GROUP BY 1, 2, 3, 4, 5, 6, 7
    `, [userId]);
    const limits = await pool.query(
      `SELECT category_id, amount, rollover, TO_CHAR(${LIMIT_DATE}, 'YYYY-MM-DD') AS date FROM budgets
        WHERE user_id = $1 ORDER BY ${LIMIT_DATE}`, [userId]);
    const unpaid = await pool.query(
      `SELECT amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date FROM bills_and_items
        WHERE user_id = $1 AND status = 'pending' AND item_type = 'bill'`, [userId]);
    const setAside = await pool.query('SELECT COALESCE(SUM(amount), 0) AS total FROM reserves WHERE user_id = $1', [userId]);
    const insights = buildInsights({
      today,
      paydays,
      paidOn,
      rows: moneyRows.rows.map((r: any) => ({ ...r, amount: Number(r.amount) })),
      limits: limits.rows.map((r: any) => ({ ...r, amount: Number(r.amount) })),
      balance,
      setAside: Number(setAside.rows[0]?.total ?? 0),
      bills: unpaid.rows.map((r: any) => ({ ...r, amount: Number(r.amount) })),
      debtPayments: parseFloat(debtTotal.rows[0]?.monthly_payments ?? 0),
      totalDebt: parseFloat(debtTotal.rows[0]?.total ?? 0),
      // Goals may hold money from before tracking began; take the larger figure
      // so the same pesos are not counted twice.
      moneyKept: Math.max(opening + allTime.income - allTime.expense, goalsSaved),
    });

    res.json({
      period: { ...period, next_payday: periodStart(index + 1, paydays, paidOn), paydays },
      total_balance: balance,
      reserved,
      free_to_spend: Math.round((balance - reserved.total) * 100) / 100,
      due_debts: dueDebts.rows,
      total_income: allTime.income,
      total_expenses: allTime.expense,
      total_saved: saved,
      monthly_income: thisMonth.income,
      budget_income: budgetIncome,
      monthly_expenses: thisMonth.expense,
      monthly_saved: thisMonth.saved - thisMonth.withdrawn,
      pending_bills_total: parseFloat(pendingBillsTotal.rows[0].total),
      pending_bills_count: pendingBillsTotal.rows[0].count,
      upcoming_bills: pendingBills.rows.map((bill: any) => ({ ...bill, amount: parseFloat(bill.amount) })),
      health_score: insights.health.score,
      health_factors: insights.health.factors,
      current: insights.current,
      overall: insights.overall,
      month_trend: insights.months,
      spending_by_category: insights.current.categories.map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] })),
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
