import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip } from 'chart.js';

// Only what the income/spending bar chart draws. 'chart.js/auto' would bundle
// every chart type, scale and plugin.
Chart.register(BarController, BarElement, CategoryScale, LinearScale, Legend, Tooltip);
import { api } from '../api.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, dueState } from '../utils/date.js';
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

function renderSummary(summary: DashboardData): string {
  // Without recent income there is nothing to score.
  const scored = summary.health_score !== null;
  const score = summary.health_score ?? 0;
  return `
    <section class="balance-card" aria-label="Balance">
      <div>
        <div class="label">Available balance</div>
        <div class="balance-figure">${peso(summary.total_balance)}</div>
        ${summary.total_saved > 0 ? `<div class="label">plus ${peso(summary.total_saved)} set aside in savings and investments</div>` : ''}
        <div class="balance-flows">
          <div class="in"><span class="label">Income this month</span><strong>${peso(summary.monthly_income)}</strong></div>
          <div><span class="label">Spent this month</span><strong>${peso(summary.monthly_expenses)}</strong></div>
          <div><span class="label">Set aside this month</span><strong>${peso(summary.monthly_saved)}</strong></div>
        </div>
      </div>
      <div class="health">
        <div class="health-ring" style="--score: ${score};"><span>${scored ? score : '—'}</span></div>
        <div class="label">Financial health<br>${scored ? 'out of 100' : 'add recent income'}</div>
      </div>
    </section>
    ${scored ? renderHealthFactors(summary) : ''}
    <section class="stat-row">
      ${stat('wallet', 'Available to budget', peso(summary.budget_income), 'Received in the last 30 days')}
      ${stat('bills', 'Bills to pay', peso(summary.pending_bills_total), `${summary.pending_bills_count} pending`)}
      ${stat('debts', 'Total debt', peso(summary.active_debts_total), 'Active balances')}
      ${stat('savings', 'Savings progress', `${summary.savings_progress}%`, 'Across all goals')}
    </section>
  `;
}

function renderUpcomingBills(summary: DashboardData): string {
  if (!summary.upcoming_bills.length) return '<div class="empty-state">No pending bills. You are all caught up.</div>';
  return summary.upcoming_bills.map((bill) => {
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
  if (!categories.length) return '<div class="empty-state">No spending this month.</div>';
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
      labels: data.map((t) => formatMonthName(t.month)),
      datasets: [
        { label: 'Income', data: data.map((t) => t.income), backgroundColor: token('--color-chart-income'), borderRadius: 6, maxBarThickness: 24 },
        { label: 'Spending', data: data.map((t) => t.expenses), backgroundColor: token('--color-navy'), borderRadius: 6, maxBarThickness: 24 },
        { label: 'Set aside', data: data.map((t) => t.saved), backgroundColor: token('--color-royal'), borderRadius: 6, maxBarThickness: 24 },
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
        <div class="card-head"><h3>Money in and out</h3><span class="muted">6 months</span></div>
        <div class="chart-box"><canvas id="chart-income-vs-expenses"></canvas></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Where it went</h3><span class="muted">This month</span></div>
        <div id="dashboard-categories" class="empty-state">Loading…</div>
      </section>
    </div>
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Upcoming bills</h3><a href="#bills" class="btn btn-ghost btn-sm">View all</a></div>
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
