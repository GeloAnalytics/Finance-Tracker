// Everything the Overview shows. The advisor is told the same figures.
import pool from '../db/connection';
import { buildInsights } from './insights';
import { loadReserved, loadSchedule, LIMIT_DATE } from './reserved';
import { periodAt, periodIndex, periodNumber, periodStart } from './budget-math';
import { loadPlanInputs } from './plan-data';
import { buildPlan } from './planner';
import { buildOutlook } from './outlook';
import { lendingSummary, loadLoans } from './lending';

const CHART_COLORS = ['#7c5cfc','#34d399','#f59e0b','#ef4444','#3b82f6','#ec4899','#8b5cf6','#14b8a6','#f97316','#6366f1','#a855f7','#06b6d4'];

// Money filed under a savings category is set aside, not spent; income filed
// there is that money coming back out, not new income. Borrowed money, money lent
// and money paid back are kinds of their own: in the balance, but never income or
// spending.
const KIND = `CASE WHEN c.budget_group = 'savings' THEN CASE WHEN t.type = 'expense' THEN 'saved' ELSE 'withdrawn' END ELSE t.type END`;
const FROM_TRANSACTIONS = 'FROM transactions t LEFT JOIN categories c ON c.id = t.category_id';

type Totals = { income: number; expense: number; saved: number; withdrawn: number; borrowed: number; lent: number; repaid: number };

function toTotals(rows: any[]): Totals {
  const totals: Totals = { income: 0, expense: 0, saved: 0, withdrawn: 0, borrowed: 0, lent: 0, repaid: 0 };
  rows.forEach((r: any) => { totals[r.kind as keyof Totals] = parseFloat(r.total); });
  return totals;
}

export async function loadOverview(userId: number, today: string) {
  // The pay period today falls in; the calendar month when no paydays are set.
  // The `monthly_*` figures below cover it.
  const schedule = await loadSchedule(userId);
  const { paydays, paidOn, joined } = schedule;
  const index = periodIndex(today, paydays, paidOn, joined);
  const period = periodNumber(index, paydays, paidOn, joined);
  const nextPayday = periodStart(index + 1, paydays, paidOn, joined);

  const [
    allTimeRows, periodRows, rollingIncome, trend, recent, debts, savingsTotal, pendingBills, pendingBillsTotal,
    wallets, reserved, moneyRows, limits, unpaid, planInputs, loans, kept,
  ] = await Promise.all([
    pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS} WHERE t.user_id = $1 GROUP BY 1
    `, [userId]),
    pool.query(`
      SELECT ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE t.date BETWEEN $1::date AND $2::date AND t.user_id = $3
      GROUP BY 1
    `, [period.start, period.end, userId]),
    // The money the next budget can draw on. Paid by the calendar, a salary
    // received on the 30th usually funds the following month, so look back 30
    // days; with paydays set it is simply this period's income.
    pool.query(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM transactions
      WHERE type = 'income' AND date >= $2::date - 30 AND date <= $2::date
        AND savings_goal_id IS NULL AND user_id = $1
    `, [userId, today]),
    // The last six periods.
    pool.query(`
      SELECT TO_CHAR(t.date, 'YYYY-MM-DD') AS date, ${KIND} AS kind, COALESCE(SUM(t.amount), 0) AS total
      ${FROM_TRANSACTIONS}
      WHERE t.date >= $2::date AND t.user_id = $1
      GROUP BY 1, 2 ORDER BY 1
    `, [userId, periodStart(index - 5, paydays, paidOn, joined)]),
    pool.query(`
      SELECT t.*, c.name as category_name, c.icon as category_icon
      FROM transactions t LEFT JOIN categories c ON t.category_id = c.id
      WHERE t.user_id = $1
      ORDER BY t.date DESC, t.created_at DESC LIMIT 5
    `, [userId]),
    // Active debts, and whether this month's payment is recorded.
    pool.query(`
      SELECT d.id, d.name, d.due_date AS due_day, d.minimum_payment, d.current_balance, d.interest_rate,
          EXISTS (SELECT 1 FROM transactions t WHERE t.debt_id = d.id AND t.type = 'expense'
            AND date_trunc('month', t.date) = date_trunc('month', $2::date)) AS paid_this_month
        FROM debts d WHERE d.user_id = $1 AND d.is_active = true
    `, [userId, today]),
    pool.query(
      'SELECT COALESCE(SUM(current_amount), 0) as saved, COALESCE(SUM(target_amount), 0) as target FROM savings_goals WHERE user_id = $1',
      [userId]),
    // Pending bills are commitments, not expenses yet.  Surface them beside
    // cash activity without adding them to balances or expense totals (which
    // would double-count them once paid).
    pool.query(`
      SELECT b.id, b.name, b.amount, b.due_date, c.name AS category_name, c.icon AS category_icon
      FROM bills_and_items b
      LEFT JOIN categories c ON c.id = b.category_id
      WHERE b.status = 'pending' AND b.item_type = 'bill' AND b.user_id = $1
      ORDER BY b.due_date ASC NULLS LAST, b.created_at ASC
      LIMIT 5
    `, [userId]),
    pool.query(`
      SELECT COALESCE(SUM(amount * COALESCE(repeat_left, 1)), 0) AS total, COUNT(*)::int AS count
      FROM bills_and_items
      WHERE status = 'pending' AND item_type = 'bill' AND user_id = $1
    `, [userId]),
    // Money that was in the wallets before anything was recorded.
    pool.query('SELECT COALESCE(SUM(opening_balance), 0) AS total FROM wallets WHERE user_id = $1', [userId]),
    loadReserved(userId, today, schedule),
    // Everything the two Overview views are worked out from.
    pool.query(`
      SELECT TO_CHAR(t.date, 'YYYY-MM-DD') AS date, t.type, t.category_id, c.name, c.icon, c.budget_group,
             (t.reserve_id IS NOT NULL) AS from_reserve,
             (t.debt_id IS NOT NULL OR t.id IN (
               SELECT paid_transaction_id FROM bills_and_items
                WHERE user_id = $1 AND item_type = 'bill' AND paid_transaction_id IS NOT NULL
             )) AS committed,
             SUM(t.amount) AS amount
      ${FROM_TRANSACTIONS} WHERE t.user_id = $1
      GROUP BY 1, 2, 3, 4, 5, 6, 7, 8
    `, [userId]),
    pool.query(
      `SELECT category_id, amount, rollover, TO_CHAR(${LIMIT_DATE}, 'YYYY-MM-DD') AS date FROM budgets
        WHERE user_id = $1 ORDER BY ${LIMIT_DATE}`, [userId]),
    pool.query(
      `SELECT TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date FROM bills_and_items
        WHERE user_id = $1 AND status = 'pending' AND item_type = 'bill'`, [userId]),
    loadPlanInputs(userId, [today, nextPayday], today, schedule),
    loadLoans(userId),
    // Goals that hold spending money for later.
    pool.query(
      `SELECT name, current_amount AS amount, TO_CHAR(spend_from, 'YYYY-MM-DD') AS "from" FROM savings_goals
        WHERE user_id = $1 AND spend_from IS NOT NULL AND current_amount > 0 ORDER BY spend_from, id`, [userId]),
  ]);

  const allTime = toTotals(allTimeRows.rows);
  const thisPeriod = toTotals(periodRows.rows);

  const trendMap: Record<string, { income: number; expenses: number; saved: number }> = {};
  trend.rows.forEach((r: any) => {
    const { start } = periodAt(r.date, paydays, paidOn, joined);
    const bucket = trendMap[start] ?? (trendMap[start] = { income: 0, expenses: 0, saved: 0 });
    const total = parseFloat(r.total);
    if (r.kind === 'withdrawn') bucket.saved -= total;
    else if (r.kind === 'saved') bucket.saved += total;
    else if (r.kind === 'expense') bucket.expenses += total;
    else if (r.kind === 'income') bucket.income += total;
  });

  const owing = debts.rows
    .map((d: any) => ({
      id: d.id as number, name: d.name as string, balance: Number(d.current_balance),
      annualRate: Number(d.interest_rate), minPayment: Number(d.minimum_payment),
    }))
    .filter((d) => d.balance > 0);
  const totalDebt = owing.reduce((sum, d) => sum + d.balance, 0);
  const debtPayments = owing.reduce(
    (sum, d) => sum + (d.minPayment > 0 ? Math.min(d.minPayment, d.balance) : d.balance * 0.05), 0);

  const goalsSaved = parseFloat(savingsTotal.rows[0].saved);
  const goalsTarget = parseFloat(savingsTotal.rows[0].target);
  const opening = Number(wallets.rows[0].total);
  const saved = allTime.saved - allTime.withdrawn;
  const cash = opening + allTime.income + allTime.borrowed + allTime.repaid - allTime.expense - allTime.lent;
  const owedToYou = lendingSummary(loans, today);
  const balance = cash - saved;

  const rows = moneyRows.rows.map((r: any) => ({ ...r, amount: Number(r.amount) }));
  const insights = buildInsights({
    today,
    paydays,
    paidOn,
    joined,
    rows,
    limits: limits.rows.map((r: any) => ({ ...r, amount: Number(r.amount) })),
    bills: unpaid.rows,
    debtPayments,
    totalDebt,
    // Goals may hold money from before tracking began; take the larger figure
    // so the same pesos are not counted twice.
    moneyKept: Math.max(cash, goalsSaved),
    owedToUser: owedToYou.total,
  });
  const [now, next] = planInputs.map(buildPlan);
  const outlook = buildOutlook({
    today, next_payday: nextPayday, balance, setAside: reserved.set_aside,
    kept: kept.rows.map((k: any) => ({ ...k, amount: Number(k.amount) })), entries: rows, now, next, debts: owing,
  });

  const keptNow = outlook.kept.reduce((sum, k) => sum + k.amount, 0);

  return {
    period: { ...period, next_payday: nextPayday, paydays },
    total_balance: balance,
    reserved,
    free_to_spend: Math.round((outlook.balance_today + keptNow - reserved.total) * 100) / 100,
    outlook,
    due_debts: debts.rows
      .filter((d: any) => Number(d.current_balance) > 0 && d.due_day !== null)
      .map(({ id, name, due_day, minimum_payment, paid_this_month }: any) =>
        ({ id, name, due_day, minimum_payment, paid_this_month })),
    total_income: allTime.income,
    total_expenses: allTime.expense,
    total_saved: saved,
    monthly_income: thisPeriod.income,
    monthly_borrowed: thisPeriod.borrowed,
    monthly_lent: thisPeriod.lent,
    monthly_repaid: thisPeriod.repaid,
    owed_to_you: owedToYou,
    budget_income: paydays.length ? thisPeriod.income : parseFloat(rollingIncome.rows[0].total),
    monthly_expenses: thisPeriod.expense,
    monthly_saved: thisPeriod.saved - thisPeriod.withdrawn,
    pending_bills_total: parseFloat(pendingBillsTotal.rows[0].total),
    pending_bills_count: pendingBillsTotal.rows[0].count,
    upcoming_bills: pendingBills.rows.map((bill: any) => ({ ...bill, amount: parseFloat(bill.amount) })),
    health_score: insights.health.score,
    health_factors: insights.health.factors,
    current: insights.current,
    overall: insights.overall,
    recorded: insights.recorded,
    month_trend: insights.months,
    spending_by_category: insights.current.categories.map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] })),
    monthly_trend: Object.entries(trendMap).map(([start, v]) => ({ start, ...v })),
    recent_transactions: recent.rows,
    active_debts_total: totalDebt,
    savings_progress: goalsTarget > 0 ? Math.round((goalsSaved / goalsTarget) * 100) : 0,
  };
}
