import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip } from 'chart.js';

// Only what the income/spending bar chart draws. 'chart.js/auto' would bundle
// every chart type, scale and plugin.
Chart.register(BarController, BarElement, CategoryScale, LinearScale, Legend, Tooltip);
import { api } from '../api.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, dueState, parseDate, todayString } from '../utils/date.js';
import { openPaydayDialog, periodLabel } from '../utils/paydays.js';
import { debtDueDate } from '../utils/budget-math.js';
import { peso, token } from '../utils/format.js';
import { icon, IconName } from '../icons.js';
import type { Transaction, DashboardData } from '../types.js';

let trendChart: Chart | null = null;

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

function renderHealthFactors(summary: DashboardData): string {
  return `
    <details class="card health-details">
      <summary>How your health score is worked out <span class="muted">Last 90 days</span></summary>
      ${summary.health_factors.map((f) => `
        <div class="meter">
          <div class="meter-head"><span>${escapeHtml(f.label)}</span><span class="amount">${f.points} / ${f.max}</span></div>
          <div class="progress"><span style="width: ${(f.points / f.max) * 100}%;"></span></div>
          <div class="muted">${escapeHtml(f.detail)}</div>
        </div>
      `).join('')}
    </details>
  `;
}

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

function renderSummary(summary: DashboardData): string {
  // Without recent income there is nothing to score.
  const scored = summary.health_score !== null;
  const score = summary.health_score ?? 0;
  const { period } = summary;
  const byPay = period.paydays.length > 0;
  // The pay period's dates sit under the figures, so the labels stay short.
  const span = byPay ? '' : ' this month';
  const daysLeft = Math.round((parseDate(period.next_payday).getTime() - parseDate(todayString()).getTime()) / 86_400_000);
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
      <div class="health">
        <div class="health-ring" style="--score: ${score};"><span>${scored ? score : '—'}</span></div>
        <div class="label">Financial health<br>${scored ? 'out of 100' : 'add recent income'}</div>
      </div>
    </section>
    ${renderReserved(summary)}
    ${scored ? renderHealthFactors(summary) : ''}
    <section class="stat-row">
      ${byPay
        ? stat('wallet', 'Next payday', formatDate(period.next_payday, { month: 'short', day: 'numeric' }), daysLeft === 1 ? 'Tomorrow' : `In ${daysLeft} days`)
        : stat('wallet', 'Available to budget', peso(summary.budget_income), 'Received in the last 30 days')}
      ${stat('bills', 'Bills to pay', peso(summary.pending_bills_total), `${summary.pending_bills_count} pending, all payments left`)}
      ${stat('debts', 'Total debt', peso(summary.active_debts_total), 'Active balances')}
      ${stat('savings', 'Savings progress', `${summary.savings_progress}%`, 'Across all goals')}
    </section>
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
  return categories.slice(0, 6).map((c) => `
    <div class="meter">
      <div class="meter-head">
        <span>${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</span>
        <span class="amount">${peso(c.amount)}</span>
      </div>
      <div class="progress"><span style="width: ${largest > 0 ? (c.amount / largest) * 100 : 0}%;"></span></div>
    </div>
  `).join('');
}

function renderTrendChart(summary: DashboardData) {
  const canvas = document.getElementById('chart-income-vs-expenses') as HTMLCanvasElement | null;
  if (!canvas) return;
  const data = summary.monthly_trend ?? [];
  if (!data.length) {
    canvas.parentElement!.innerHTML = '<div class="empty-state">Record a transaction to see your trend.</div>';
    return;
  }

  const font = { family: token('--font-body'), size: 12 };
  const tick = token('--color-ink-2');

  trendChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: data.map((t) => summary.period.paydays.length
        ? formatDate(t.start, { month: 'short', day: 'numeric' })
        : formatMonthName(t.start)),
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

export const renderDashboard = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  trendChart?.destroy();
  trendChart = null;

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
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Money in and out</h3><span class="muted" id="dashboard-trend-span">6 months</span></div>
        <div class="chart-box"><canvas id="chart-income-vs-expenses"></canvas></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Where it went</h3><span class="muted" id="dashboard-category-span">This month</span></div>
        <div id="dashboard-categories" class="empty-state">Loading…</div>
      </section>
    </div>
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Coming up</h3><a href="#bills" class="btn btn-ghost btn-sm">View all</a></div>
        <div id="dashboard-upcoming-bills" class="rows"><div class="empty-state">Loading…</div></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Recent activity</h3><a href="#transactions" class="btn btn-ghost btn-sm">View all</a></div>
        <div id="dashboard-recent-tx" class="rows"><div class="empty-state">Loading…</div></div>
      </section>
    </div>
  `;

  const set = (id: string, html: string, className?: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (className !== undefined) el.className = className;
    el.innerHTML = html;
  };

  try {
    const summary: DashboardData = await api.getDashboard();
    set('dashboard-summary', renderSummary(summary));
    document.getElementById('btn-paydays')?.addEventListener('click',
      () => openPaydayDialog(summary.period.paydays, () => void renderDashboard()));
    if (summary.period.paydays.length) {
      set('dashboard-trend-span', '6 pay periods');
      set('dashboard-category-span', 'This pay period');
    }
    set('dashboard-categories', renderCategories(summary), '');
    set('dashboard-upcoming-bills', renderUpcomingBills(summary));
    set('dashboard-recent-tx', renderRecent(summary.recent_transactions));
    renderTrendChart(summary);
  } catch (error) {
    console.error('Failed to load dashboard', error);
    // Zeros would read as real balances; say that loading failed instead.
    set('dashboard-summary', '<div class="card empty-state">Could not load your summary. Check your connection and try again.</div>');
    set('dashboard-categories', 'Could not load spending.');
    set('dashboard-upcoming-bills', '<div class="empty-state">Could not load bills.</div>');
    set('dashboard-recent-tx', '<div class="empty-state">Could not load transactions.</div>');
  }
};
