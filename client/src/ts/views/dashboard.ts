import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip } from 'chart.js';

// Only what the income/spending bar chart draws. 'chart.js/auto' would bundle
// every chart type, scale and plugin.
Chart.register(BarController, BarElement, CategoryScale, LinearScale, Legend, Tooltip);
import { api } from '../api.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, dueState, todayString } from '../utils/date.js';
import { openPaydayDialog, periodLabel } from '../utils/paydays.js';
import { debtDueDate } from '../utils/budget-math.js';
import { peso, token } from '../utils/format.js';
import { icon, IconName } from '../icons.js';
import type { Transaction, DashboardData } from '../types.js';

type View = 'now' | 'big';

/** Kept between visits, so coming back to the Overview keeps the view. */
let view: View = 'now';
let charts: Partial<Record<View, Chart>> = {};

const formatMonthName = (value: string) => {
  const [year, month] = value.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
};

const stat = (iconName: IconName, label: string, value: string, note: string) => `
  <div class="stat">
    <div class="stat-label">${icon(iconName, 16)}${label}</div>
    <div class="stat-value">${value}</div>
    <div class="stat-note">${note}</div>
  </div>
`;

const percent = (share: number) => `${Math.round(share * 100)}%`;
const shortDate = (value: string) => formatDate(value, { month: 'short', day: 'numeric' });

const rating = (score: number) => (score >= 80 ? 'Strong' : score >= 60 ? 'Fair' : score >= 40 ? 'Needs work' : 'At risk');

/** "pay period" for an account with paydays, otherwise "month". */
const unitOf = (summary: DashboardData) => (summary.period.paydays.length ? 'pay period' : 'month');

/** How much of the balance is not already spoken for, and what is holding the rest. */
function renderReserved(summary: DashboardData): string {
  const { reserved, free_to_spend: free } = summary;
  const span = summary.period.paydays.length ? 'pay period' : 'month';
  const line = (label: string, note: string, amount: number, href: string) => `
    <div class="row">
      <span class="tile">${icon(href === '#bills' ? 'bills' : 'budget', 16)}</span>
      <div><a class="row-title" href="${href}">${label}</a><div class="row-meta">${note}</div></div>
      <span class="amount">${peso(amount)}</span>
    </div>
  `;
  return `
    <section class="card" aria-label="Free to spend">
      <div class="card-head">
        <h3>Free to spend</h3>
        <span class="stat-value ${free < 0 ? 'negative' : 'positive'}">${peso(free)}</span>
      </div>
      <p class="muted">${free < 0
        ? 'You have reserved more than is in your balance.'
        : `Your balance less ${peso(reserved.total)} that is already spoken for.`}</p>
      ${reserved.total > 0 ? `<div class="rows">
        ${reserved.budgets ? line('Left in budget limits', `This ${span}’s limits you have not spent yet`, reserved.budgets, '#budget') : ''}
        ${reserved.bills ? line('Bills due now', 'Due today or overdue, and not covered by a limit', reserved.bills, '#bills') : ''}
        ${reserved.set_aside ? line('Set aside', 'Money you put away for something', reserved.set_aside, '#budget') : ''}
      </div>` : ''}
    </section>
  `;
}

function renderBalance(summary: DashboardData): string {
  // Without income there is nothing to score.
  const score = summary.health_score;
  const { period } = summary;
  const byPay = period.paydays.length > 0;
  // The pay period's dates sit under the figures, so the labels stay short.
  const span = byPay ? '' : ' this month';
  return `
    <section class="balance-card" aria-label="Balance">
      <div>
        <div class="label">Available balance</div>
        <div class="balance-figure">${peso(summary.total_balance)}</div>
        ${summary.total_saved > 0 ? `<div class="label">plus ${peso(summary.total_saved)} in savings and investments</div>` : ''}
        <div class="balance-flows">
          <div class="in"><span class="label">Income${span}</span><strong>${peso(summary.monthly_income)}</strong></div>
          <div><span class="label">Spent${span}</span><strong>${peso(summary.monthly_expenses)}</strong></div>
          <div><span class="label">Saved${span}</span><strong>${peso(summary.monthly_saved)}</strong></div>
        </div>
        <div class="label balance-period">
          ${byPay ? `Pay period ${periodLabel(period)} ·` : ''}
          <button type="button" class="link-button" id="btn-paydays">${byPay ? 'Change paydays' : 'Paid twice a month? Set your paydays'}</button>
        </div>
      </div>
      <button type="button" class="health health-button" data-view="big" aria-label="See how your financial health is worked out">
        <span class="health-ring" style="--score: ${score ?? 0};"><span>${score ?? '—'}</span></span>
        <span class="label">Financial health<br>${score === null ? 'add your income' : rating(score)}</span>
      </button>
    </section>
  `;
}

/** The small picture: how the current period is going. */
function renderNow(summary: DashboardData): string {
  const { current, period } = summary;
  const byPay = period.paydays.length > 0;
  const unit = unitOf(summary);
  const change = current.previous_spending === null ? null : summary.monthly_expenses - current.previous_spending;
  const limits = current.limits;
  const used = limits && limits.total > 0 ? limits.spent / limits.total : null;
  const until = `${current.days_left} day${current.days_left === 1 ? '' : 's'}, until ${shortDate(period.next_payday)}`;
  const last = byPay ? 'pay' : 'month';
  return `
    <section class="stat-row pairs">
      ${stat('wallet', byPay ? 'Left from this pay' : 'Left from this month', `<span class="${current.left < 0 ? 'negative' : ''}">${peso(current.left)}</span>`,
        current.left < 0 ? 'Spent and saved more than came in' : 'Income less spent and saved')}
      ${stat('budget', 'You can use a day', peso(current.per_day),
        `For ${until}${current.bills_before_next > 0 ? ` · ${peso(current.bills_before_next)} in bills falls due first, not taken out` : ''}`)}
      ${stat('activity', `Spending vs last ${last}`, change === null ? '—' : `<span class="${change > 0 ? 'negative' : 'positive'}">${peso(Math.abs(change))}</span>`,
        change === null ? `Needs a full earlier ${unit}` : `${change > 0 ? 'More' : 'Less'} than by the same day last ${last}`)}
      ${stat('budget', 'Limits used', used === null ? '—' : percent(used),
        limits && used !== null
          ? `${peso(limits.spent)} of ${peso(limits.total)}, with ${percent(current.day / current.days)} of the ${unit} gone`
          : `No limits for this ${unit}`)}
    </section>
    ${renderReserved(summary)}
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Where it went</h3><span class="muted">This ${unit}</span></div>
        ${renderCategories(summary)}
      </section>
      ${byPay ? `<section class="card">
        <div class="card-head"><h3>Pay by pay</h3><span class="muted">6 pay periods</span></div>
        <div class="chart-box"><canvas id="chart-now"></canvas></div>
      </section>` : ''}
    </div>
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Coming up</h3><a href="#bills" class="btn btn-ghost btn-sm">View all</a></div>
        <div class="rows">${renderUpcomingBills(summary)}</div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Recent activity</h3><a href="#transactions" class="btn btn-ghost btn-sm">View all</a></div>
        <div class="rows">${renderRecent(summary.recent_transactions)}</div>
      </section>
    </div>
  `;
}

function renderHealth(summary: DashboardData): string {
  const { overall, health_score: score } = summary;
  const unit = unitOf(summary);
  const basis = overall.periods
    ? `Based on ${overall.periods} complete ${unit}${overall.periods === 1 ? '' : 's'}, ${shortDate(overall.from)} – ${shortDate(overall.to)}`
    : `Early estimate from this ${unit} so far, until one is complete`;
  return `
    <section class="card" aria-label="Financial health">
      <div class="card-head">
        <h3>Financial health</h3>
        <span class="stat-value">${score === null ? '—' : `${score} · ${rating(score)}`}</span>
      </div>
      <p class="muted">${score === null ? 'Record your income to get a score.' : basis}</p>
      ${summary.health_factors.map((f) => `
        <div class="meter">
          <div class="meter-head"><span>${escapeHtml(f.label)}</span><span class="amount">${f.points} / ${f.max}</span></div>
          <div class="progress"><span style="width: ${(f.points / f.max) * 100}%;"></span></div>
          <div class="muted">${escapeHtml(f.detail)}</div>
          ${f.next ? `<div class="form-hint">${escapeHtml(f.next)}</div>` : ''}
        </div>
      `).join('')}
    </section>
  `;
}

/** The big picture: where things stand over about three months. */
function renderBig(summary: DashboardData): string {
  const { overall } = summary;
  const earlier = overall.earlier_monthly_spending;
  const trend = earlier ? (overall.monthly_spending - earlier) / earlier : null;
  const largest = Math.max(...overall.categories.map((c) => c.amount), 0);
  return `
    ${renderHealth(summary)}
    <section class="stat-row">
      ${stat('wallet', 'Net worth', `<span class="${overall.net_worth < 0 ? 'negative' : ''}">${peso(overall.net_worth)}</span>`,
        `Cash and savings of ${peso(overall.money_kept)}, less ${peso(summary.active_debts_total)} of debt`)}
      ${stat('activity', 'Income a month', peso(overall.monthly_income), 'On average')}
      ${stat('activity', 'Spending a month', peso(overall.monthly_spending),
        trend === null ? 'On average' : `${trend > 0 ? 'Up' : 'Down'} ${percent(Math.abs(trend))} on the months before`)}
      ${stat('savings', 'Savings rate', overall.savings_rate === null ? '—' : percent(overall.savings_rate),
        `Share of income not spent · ${peso(overall.monthly_saved)} a month put in savings`)}
      ${stat('wallet', 'Money would last', overall.months_covered === null ? '—' : `${overall.months_covered >= 12 ? '12+' : overall.months_covered.toFixed(1)} months`,
        'At your usual spending, without income')}
      ${stat('debts', 'Debt payments', overall.debt_share === null ? '—' : percent(overall.debt_share), 'Share of monthly income')}
      ${stat('debts', 'Total debt', peso(summary.active_debts_total), 'Active balances')}
      ${stat('bills', 'Bills to pay', peso(summary.pending_bills_total), `${summary.pending_bills_count} pending, all payments left`)}
      ${stat('savings', 'Savings progress', `${summary.savings_progress}%`, 'Across all goals')}
    </section>
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Month by month</h3><span class="muted">6 months</span></div>
        <div class="chart-box"><canvas id="chart-big"></canvas></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Where it goes</h3><span class="muted">A month, on average</span></div>
        ${overall.categories.length ? overall.categories.map((c) => `
          <div class="meter">
            <div class="meter-head">
              <span>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</span>
              <span class="amount">${peso(c.amount)}</span>
            </div>
            <div class="progress"><span style="width: ${largest > 0 ? (c.amount / largest) * 100 : 0}%;"></span></div>
          </div>
        `).join('') : '<div class="empty-state">No spending yet.</div>'}
      </section>
    </div>
  `;
}

/** Debt payments due within a week, or past their day with nothing recorded. */
function renderDueDebts(summary: DashboardData): string {
  const today = todayString();
  return summary.due_debts.map((debt) => {
    const due = debtDueDate(debt.due_day, debt.paid_this_month, today);
    const state = dueState(due, today);
    if (!state) return '';
    return `
      <div class="row">
        <span class="tile">${icon('debts', 16)}</span>
        <div>
          <div class="row-title">${escapeHtml(debt.name)}</div>
          <div class="row-meta">
            <span>Due ${formatDate(due)}</span>
            <span class="badge badge-warning">${state === 'overdue' ? 'No payment recorded' : 'Due soon'}</span>
          </div>
        </div>
        <span class="amount">${peso(debt.minimum_payment)}</span>
      </div>
    `;
  }).join('');
}

function renderUpcomingBills(summary: DashboardData): string {
  const debts = renderDueDebts(summary);
  if (!summary.upcoming_bills.length && !debts) return '<div class="empty-state">Nothing due. You are all caught up.</div>';
  return debts + summary.upcoming_bills.map((bill) => {
    const state = dueState(bill.due_date);
    return `
      <div class="row">
        <span class="tile">${escapeHtml(bill.category_icon ?? '🧾')}</span>
        <div>
          <div class="row-title">${escapeHtml(bill.name)}</div>
          <div class="row-meta">
            <span>${bill.due_date ? `Due ${formatDate(bill.due_date)}` : 'No due date'}</span>
            ${state === 'overdue' ? '<span class="badge badge-negative">Overdue</span>' : state === 'soon' ? '<span class="badge badge-warning">Due soon</span>' : ''}
          </div>
        </div>
        <span class="amount">${peso(bill.amount)}</span>
      </div>
    `;
  }).join('');
}

function renderRecent(transactions: Transaction[] | undefined): string {
  if (!transactions?.length) return '<div class="empty-state">No transactions yet.</div>';
  return transactions.map((tx) => `
    <div class="row">
      <span class="tile">${escapeHtml(tx.category_icon || '•')}</span>
      <div>
        <div class="row-title">${escapeHtml(tx.description ?? tx.category_name ?? 'Transaction')}</div>
        <div class="row-meta"><span>${formatDate(tx.date, { month: 'short', day: 'numeric' })}</span><span>${escapeHtml(tx.category_name || 'Uncategorized')}</span></div>
      </div>
      <span class="amount ${tx.type === 'income' ? 'positive' : ''}">${tx.type === 'income' ? '+' : '−'}${peso(tx.amount)}</span>
    </div>
  `).join('');
}

function renderCategories(summary: DashboardData): string {
  const categories = summary.spending_by_category ?? [];
  if (!categories.length) return '<div class="empty-state">No spending yet.</div>';
  const largest = Math.max(...categories.map((c) => c.amount));
  const unit = unitOf(summary);
  const compared = (amount: number, previous: number | null) => {
    if (previous === null) return '';
    const change = amount - previous;
    if (Math.abs(change) < 0.005) return `Same as last ${unit} by this day`;
    return `${peso(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than last ${unit} by this day`;
  };
  return categories.slice(0, 6).map((c) => `
    <div class="meter">
      <div class="meter-head">
        <span>${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</span>
        <span class="amount">${peso(c.amount)}</span>
      </div>
      <div class="progress"><span style="width: ${largest > 0 ? (c.amount / largest) * 100 : 0}%;"></span></div>
      <div class="row-meta">${compared(c.amount, c.previous)}</div>
    </div>
  `).join('');
}

function drawChart(canvasId: string, data: DashboardData['monthly_trend'], label: (start: string) => string): Chart | undefined {
  const canvas = document.getElementById(canvasId) as HTMLCanvasElement | null;
  if (!canvas) return;
  if (!data.length) {
    canvas.parentElement!.innerHTML = '<div class="empty-state">Record a transaction to see your trend.</div>';
    return;
  }

  const font = { family: token('--font-body'), size: 12 };
  const tick = token('--color-ink-2');

  return new Chart(canvas, {
    type: 'bar',
    data: {
      labels: data.map((t) => label(t.start)),
      datasets: [
        { label: 'Income', data: data.map((t) => t.income), backgroundColor: token('--color-chart-income'), borderRadius: 6, maxBarThickness: 24 },
        { label: 'Spending', data: data.map((t) => t.expenses), backgroundColor: token('--color-navy'), borderRadius: 6, maxBarThickness: 24 },
        { label: 'Saved', data: data.map((t) => t.saved), backgroundColor: token('--color-royal'), borderRadius: 6, maxBarThickness: 24 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { color: tick, font, boxWidth: 10, boxHeight: 10, usePointStyle: true } },
        tooltip: {
          backgroundColor: token('--color-navy'),
          padding: 10,
          callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${peso(Number(ctx.raw))}` },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: tick, font } },
        y: {
          border: { display: false },
          grid: { color: token('--color-rule') },
          ticks: { color: tick, font, callback: (v) => `₱${Number(v) >= 1000 ? `${(Number(v) / 1000).toFixed(0)}k` : v}` },
        },
      },
    },
  });
}

/** Shows one view. Its chart is drawn the first time it can be measured. */
function showView(next: View, summary: DashboardData) {
  view = next;
  for (const name of ['now', 'big'] as const) {
    document.getElementById(`view-${name}`)?.classList.toggle('hidden', name !== next);
    const tab = document.getElementById(`tab-${name}`);
    tab?.classList.toggle('active', name === next);
    tab?.setAttribute('aria-selected', String(name === next));
  }
  if (charts[next]) return;
  charts[next] = next === 'now'
    ? drawChart('chart-now', summary.monthly_trend, shortDate)
    : drawChart('chart-big', summary.month_trend, formatMonthName);
}

const destroyCharts = () => {
  Object.values(charts).forEach((chart) => chart?.destroy());
  charts = {};
};

export const renderDashboard = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  destroyCharts();

  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Overview</h2>
        <p class="page-subtitle">${today}</p>
      </div>
      <a class="btn btn-primary" href="#transactions?new=1">${icon('add')}Add transaction</a>
    </div>
    <div id="dashboard-summary" class="stack"><div class="card empty-state">Loading your summary…</div></div>
  `;

  try {
    const summary: DashboardData = await api.getDashboard();
    const target = document.getElementById('dashboard-summary');
    if (!target) return; // navigated away
    target.innerHTML = `
      ${renderBalance(summary)}
      <div class="chips" role="tablist" aria-label="Overview view">
        <button type="button" class="chip" role="tab" id="tab-now" data-view="now" aria-controls="view-now">This ${unitOf(summary)}</button>
        <button type="button" class="chip" role="tab" id="tab-big" data-view="big" aria-controls="view-big">Big picture</button>
      </div>
      <div id="view-now" class="stack" role="tabpanel" aria-labelledby="tab-now">${renderNow(summary)}</div>
      <div id="view-big" class="stack" role="tabpanel" aria-labelledby="tab-big">${renderBig(summary)}</div>
    `;
    target.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
      button.addEventListener('click', () => showView(button.dataset.view as View, summary));
    });
    document.getElementById('btn-paydays')?.addEventListener('click',
      () => openPaydayDialog(summary.period.paydays, () => void renderDashboard()));
    showView(view, summary);
  } catch (error) {
    console.error('Failed to load dashboard', error);
    // Zeros would read as real balances; say that loading failed instead.
    const target = document.getElementById('dashboard-summary');
    if (target) target.innerHTML = '<div class="card empty-state">Could not load your summary. Check your connection and try again.</div>';
  }
};
