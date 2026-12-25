import { api } from '../api.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, dueState, todayString } from '../utils/date.js';
import { openPaydayDialog, periodLabel, periodUnit } from '../utils/paydays.js';
import { needsAttention } from '../utils/attention.js';
import { entryAmount, entryCategory } from '../utils/entry.js';
import { peso } from '../utils/format.js';
import { icon, IconName } from '../icons.js';
import type { Transaction, DashboardData } from '../types.js';

type View = 'now' | 'big';

/** Kept between visits, so coming back to the Overview keeps the view. */
let view: View = 'now';

const stat = (iconName: IconName, label: string, value: string, note: string) => `
  <div class="stat">
    <div class="stat-label">${icon(iconName, 16)}${label}</div>
    <div class="stat-value">${value}</div>
    <div class="stat-note">${note}</div>
  </div>
`;

const shortDate = (value: string) => formatDate(value, { month: 'short', day: 'numeric' });

const unitOf = (summary: DashboardData) => periodUnit(summary.period.paydays);

/** How much of the balance is not already spoken for, and what is holding the rest. */
function renderReserved(summary: DashboardData): string {
  const { reserved, free_to_spend: free, outlook } = summary;
  // Due by the next payday but not today, so not part of what is reserved.
  const coming = outlook.due.items
    .filter((item) => !item.date || item.date > todayString())
    .reduce((sum, item) => sum + item.amount, 0);
  const span = unitOf(summary);
  const line = (label: string, note: string, amount: number, href: string) => `
    <div class="row">
      <span class="tile">${icon(href === '#bills' ? 'bills' : 'budget', 16)}</span>
      <div><a class="row-title" href="${href}">${label}</a><div class="row-meta">${note}</div></div>
      <span class="amount">${peso(amount)}</span>
    </div>
  `;
  const kept = outlook.kept.reduce((sum, k) => sum + k.amount, 0);
  const later = outlook.kept.filter((k) => k.from > todayString());
  const money = !kept ? 'Your balance'
    : `Your balance and ${peso(kept)} ${later.length ? `kept to spend from ${shortDate(later[0].from)}` : 'of spending money in savings'}`;
  return `
    <section class="card" aria-label="Free to spend">
      <div class="card-head">
        <h3>Free to spend</h3>
        <span class="stat-value ${free < 0 ? 'negative' : outlook.left < 0 ? '' : 'positive'}">${peso(free)}</span>
      </div>
      <p class="muted">${free < 0
        ? `You have reserved more than ${kept ? 'your balance and the spending money you kept' : 'is in your balance'}.`
        : reserved.total > 0 ? `${money}, less ${peso(reserved.total)} that is already spoken for.`
          : kept ? `${money}. Nothing in it is spoken for yet.` : 'Nothing in your balance is spoken for yet.'}${coming > 0
        ? ` Another ${peso(coming)} falls due before ${shortDate(summary.period.next_payday)}; it is taken out here on its due date.` : ''}</p>
      ${reserved.total > 0 ? `<div class="rows">
        ${reserved.budgets ? line('Left in budget limits', `This ${span}’s limits you have not spent yet`, reserved.budgets, '#budget') : ''}
        ${reserved.bills ? line('Bills due now', 'Due today or overdue, and not covered by a limit', reserved.bills, '#bills') : ''}
        ${reserved.set_aside ? line('Set aside', 'Money you put away for something', reserved.set_aside, '#budget') : ''}
      </div>` : ''}
    </section>
  `;
}

/** Says which part of the savings is really spending money. */
function keptNote({ outlook }: DashboardData): string {
  const kept = outlook.kept.reduce((sum, k) => sum + k.amount, 0);
  const later = outlook.kept.find((k) => k.from > todayString());
  return kept ? `, ${peso(kept)} of it to spend${later ? ` from ${shortDate(later.from)}` : ''}` : '';
}

/** The days until the next payday, split where money kept for later starts. */
function renderStages({ outlook, period }: DashboardData): string {
  const { stages, kept, left } = outlook;
  if (stages.length < 2) return '';
  return `
    <section class="card" aria-label="Your money until the next payday">
      <div class="card-head">
        <h3>Your money until ${shortDate(period.next_payday)}</h3>
        <span class="stat-value ${left < 0 ? 'negative' : ''}">${peso(left)}</span>
      </div>
      <div class="rows">
        ${stages.map((stage, i) => {
          const from = kept.filter((k) => (i ? k.from === stage.from : k.from <= stage.from)).map((k) => escapeHtml(k.name));
          return `
          <div class="row">
            <span class="tile">${icon(i ? 'savings' : 'wallet', 16)}</span>
            <div>
              <div class="row-title">${i ? shortDate(stage.from) : 'Now'} to ${shortDate(stage.to)}</div>
              <div class="row-meta">${stage.left < 0 ? 'Short after what is due' : `${peso(stage.per_day)} a day for ${stage.days} day${stage.days === 1 ? '' : 's'}`}${from.length ? `, with ${from.join(' and ')}` : ''}</div>
            </div>
            <span class="amount ${stage.left < 0 ? 'negative' : ''}">${peso(stage.left)}</span>
          </div>`;
        }).join('')}
      </div>
    </section>
  `;
}

function renderBalance(summary: DashboardData): string {
  const { period } = summary;
  const byPay = period.paydays.length > 0;
  // The pay period's dates sit under the figures, so the labels stay short.
  const span = byPay ? '' : ' this month';
  return `
    <section class="balance-card" aria-label="Balance">
      <div>
        <div class="label">Available balance today</div>
        <div class="balance-figure">${peso(summary.outlook.balance_today)}</div>
        ${Math.abs(summary.total_balance - summary.outlook.balance_today) >= 0.005
          ? `<div class="label">${peso(summary.total_balance)} with entries dated after today</div>` : ''}
        ${summary.total_saved > 0 ? `<div class="label">plus ${peso(summary.total_saved)} in savings and investments${keptNote(summary)}</div>` : ''}
        ${summary.owed_to_you.total > 0 ? `<div class="label">${peso(summary.owed_to_you.total)} lent out, not counted here</div>` : ''}
        <div class="balance-flows">
          <div class="in"><span class="label">Income${span}</span><strong>${peso(summary.monthly_income)}</strong></div>
          <div><span class="label">Spent${span}</span><strong>${peso(summary.monthly_expenses)}</strong></div>
          <div><span class="label">Saved${span}</span><strong>${peso(summary.monthly_saved)}</strong></div>
          ${summary.monthly_borrowed > 0 ? `<div><span class="label">Borrowed${span}</span><strong>${peso(summary.monthly_borrowed)}</strong></div>` : ''}
          ${summary.monthly_lent > 0 ? `<div><span class="label">Lent${span}</span><strong>${peso(summary.monthly_lent)}</strong></div>` : ''}
          ${summary.monthly_repaid > 0 ? `<div><span class="label">Paid back to you${span}</span><strong>${peso(summary.monthly_repaid)}</strong></div>` : ''}
        </div>
        <div class="label balance-period">
          ${byPay ? `${periodLabel(period)} ·` : ''}
          <button type="button" class="link-button" id="btn-paydays">${byPay ? 'Change period' : 'Not from the 1st? Change your budget period'}</button>
        </div>
      </div>
    </section>
  `;
}

/** Months from now as a month and year. */
const monthsAhead = (months: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + months, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

/** What this period's income has left after its spending. No average: periods differ too much. */
function keptStat({ monthly_income: income, monthly_expenses: spent, monthly_saved: saved }: DashboardData): string {
  const kept = income - spent;
  return stat('trend', kept < 0 ? 'Overspent so far' : 'Kept so far',
    income || spent ? `<span class="${kept < 0 ? 'negative' : 'positive'}">${peso(Math.abs(kept))}</span>` : '—',
    !income && !spent ? 'Record income and spending to see this'
      : kept < 0 ? `More than the ${peso(income)} that came in`
        : saved > 0 ? `Of ${peso(income)} that came in, ${peso(saved)} put in savings` : `Of ${peso(income)} that came in`);
}

/** What to act on, or that nothing needs it. */
function renderAttention(summary: DashboardData): string {
  const items = needsAttention(summary);
  return `
    <section class="card" aria-label="Needs your attention">
      <div class="card-head"><h3>Needs your attention</h3></div>
      <div class="rows">
        ${items.length ? items.map((item) => `
          <div class="row">
            <span class="tile tone-${item.tone}">${icon('info', 16)}</span>
            <div>
              <div class="row-title">${escapeHtml(item.title)}</div>
              <div class="row-meta">${escapeHtml(item.detail)}</div>
            </div>
            <a class="btn btn-ghost btn-sm" href="${item.href}">${item.action}</a>
          </div>`).join('') : '<div class="empty-state">Nothing right now. What is due is covered.</div>'}
      </div>
    </section>
  `;
}

/** The small picture: getting to the next payday, and what follows it. */
function renderNow(summary: DashboardData): string {
  const { outlook, period } = summary;
  const { due, next } = outlook;
  const payday = shortDate(period.next_payday);
  // The money there is now, up to the day more of it starts.
  const [stage, following] = outlook.stages;
  const until = following ? shortDate(following.from) : payday;
  const days = `${stage.days} day${stage.days === 1 ? '' : 's'}`;
  const expected = outlook.still_expected > 0 ? ` · ${peso(outlook.still_expected)} still to come in` : '';
  const first = due.items[0];
  return `
    <section class="stat-row pairs">
      ${stat('wallet', stage.left < 0 ? `Short before ${until}` : `Yours until ${until}`,
        `<span class="${stage.left < 0 ? 'negative' : 'positive'}">${peso(Math.abs(stage.left))}</span>`,
        `${stage.left < 0 ? 'After bills, debts and money set aside' : `${peso(stage.per_day)} a day for ${days}, bills taken out`}${expected}`)}
      ${stat('bills', `To pay before ${payday}`, peso(due.total),
        !first ? 'Nothing left to pay'
          : `${due.items.length} payment${due.items.length === 1 ? '' : 's'}, first ${escapeHtml(first.name)}${first.overdue ? ', past due' : first.date ? ` on ${shortDate(first.date)}` : ''}`)}
      ${stat('budget', `Next ${period.paydays.length > 1 ? 'pay' : 'month'}, after bills`,
        next.income > 0 ? `<span class="${next.left < 0 ? 'negative' : ''}">${peso(next.left)}</span>` : '—',
        next.income > 0 ? `${peso(next.income)} coming in, ${[
          next.due > 0 || !next.recorded ? `${peso(next.due)} due` : '', next.recorded > 0 ? `${peso(next.recorded)} already recorded` : '', next.kept > 0 ? `${peso(next.kept)} kept for it` : '',
        ].filter(Boolean).join(', ')}`
          : `${next.due > 0 ? `${peso(next.due)} due. ` : ''}Add expected income in Budget`)}
      ${keptStat(summary)}
    </section>
    ${renderStages(summary)}
    ${renderAttention(summary)}
    ${renderReserved(summary)}
    <section class="card">
      <div class="card-head"><h3>Where it went</h3><span class="muted">This ${unitOf(summary)}</span></div>
      ${renderCategories(summary.spending_by_category)}
    </section>
    <div class="split">
      <section class="card">
        <div class="card-head"><h3>Coming up</h3><a href="#bills" class="btn btn-ghost btn-sm">View all</a></div>
        ${renderComingUp(summary)}
      </section>
      <section class="card">
        <div class="card-head"><h3>Recent activity</h3><a href="#transactions" class="btn btn-ghost btn-sm">View all</a></div>
        <div class="rows">${renderRecent(summary.recent_transactions)}</div>
      </section>
    </div>
  `;
}

/** The big picture: where things stand, and everything recorded so far. */
function renderBig(summary: DashboardData): string {
  const { overall, recorded, owed_to_you: owed } = summary;
  const { debt } = summary.outlook;
  const since = `Since ${formatDate(recorded.since)}`;
  return `
    <section class="stat-row">
      ${stat('wallet', 'Net worth', `<span class="${overall.net_worth < 0 ? 'negative' : ''}">${peso(overall.net_worth)}</span>`,
        `Cash and savings of ${peso(overall.money_kept)}${owed.total > 0 ? ` and ${peso(owed.total)} owed to you` : ''}, less ${peso(summary.active_debts_total)} of debt`)}
      ${stat('debts', 'Total debt', peso(summary.active_debts_total),
        summary.active_debts_total <= 0 ? 'Nothing owed'
          : `${debt.months_left === null ? 'Minimum payments do not clear it' : `Clear by ${monthsAhead(debt.months_left)} at the minimums`}${debt.interest_a_month > 0 ? ` · ${peso(debt.interest_a_month)} interest a month` : ''}`)}
      ${owed.total > 0 ? stat('wallet', 'Owed to you', peso(owed.total),
        `${owed.people === 1 ? '1 person' : `${owed.people} people`}${owed.late.length ? `, ${owed.late.length} late` : ''}`) : ''}
      ${stat('savings', 'Put in savings', peso(summary.total_saved), since)}
      ${stat('activity', 'All income', peso(summary.total_income), since)}
      ${stat('activity', 'All spending', peso(summary.total_expenses), since)}
      ${recorded.borrowed > 0 ? stat('debts', 'Borrowed', peso(recorded.borrowed), since) : ''}
    </section>
    <section class="card">
      <div class="card-head"><h3>Where it all went</h3><span class="muted">${since}</span></div>
      ${renderCategories(recorded.categories)}
    </section>
  `;
}

/** Everything to pay before the next payday, then the bills after it. */
function renderComingUp({ outlook, period, upcoming_bills: bills }: DashboardData): string {
  const shown = new Set(outlook.due.items.filter((i) => i.source === 'bill').map((i) => i.ref_id));
  const later = bills.filter((bill) => !shown.has(bill.id));
  if (!outlook.due.items.length && !later.length) return '<div class="empty-state">Nothing due. You are all caught up.</div>';
  const line = (tile: string, name: string, when: string, badge: string, amount: number) => `
    <div class="row">
      <span class="tile">${tile}</span>
      <div>
        <div class="row-title">${escapeHtml(name)}</div>
        <div class="row-meta"><span>${when}</span>${badge}</div>
      </div>
      <span class="amount">${peso(amount)}</span>
    </div>
  `;
  const due = outlook.due.items.map((item) => line(
    icon(item.source === 'debt' ? 'debts' : 'bills', 16), item.name,
    item.date ? `Due ${formatDate(item.date)}` : 'Any day this month',
    item.overdue ? `<span class="badge badge-${item.source === 'debt' ? 'warning">No payment recorded' : 'negative">Overdue'}</span>`
      : dueState(item.date) === 'soon' ? '<span class="badge badge-warning">Due soon</span>' : '',
    item.amount,
  )).join('');
  const after = later.map((bill) => line(
    escapeHtml(bill.category_icon ?? '🧾'), bill.name, bill.due_date ? `Due ${formatDate(bill.due_date)}` : 'No due date', '', bill.amount,
  )).join('');
  return `
    ${due ? `<div class="day-heading">Before ${shortDate(period.next_payday)}</div><div class="rows">${due}</div>` : ''}
    ${after ? `<div class="day-heading">Later</div><div class="rows">${after}</div>` : ''}
  `;
}

function renderRecent(transactions: Transaction[] | undefined): string {
  if (!transactions?.length) return '<div class="empty-state">No transactions yet.</div>';
  return transactions.map((tx) => `
    <div class="row">
      <span class="tile">${escapeHtml(entryCategory(tx).icon)}</span>
      <div>
        <div class="row-title">${escapeHtml(tx.description ?? tx.category_name ?? 'Transaction')}</div>
        <div class="row-meta"><span>${formatDate(tx.date, { month: 'short', day: 'numeric' })}</span><span>${escapeHtml(entryCategory(tx).name)}</span></div>
      </div>
      ${entryAmount(tx)}
    </div>
  `).join('');
}

function renderCategories(categories: { name: string; icon: string; amount: number }[]): string {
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

/** Shows one view. */
function showView(next: View) {
  view = next;
  for (const name of ['now', 'big'] as const) {
    document.getElementById(`view-${name}`)?.classList.toggle('hidden', name !== next);
    const tab = document.getElementById(`tab-${name}`);
    tab?.classList.toggle('active', name === next);
    tab?.setAttribute('aria-selected', String(name === next));
  }
}

export const renderDashboard = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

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
      button.addEventListener('click', () => showView(button.dataset.view as View));
    });
    document.getElementById('btn-paydays')?.addEventListener('click',
      () => openPaydayDialog(summary.period.paydays, () => void renderDashboard()));
    showView(view);
  } catch (error) {
    console.error('Failed to load dashboard', error);
    // Zeros would read as real balances; say that loading failed instead.
    const target = document.getElementById('dashboard-summary');
    if (target) target.innerHTML = '<div class="card empty-state">Could not load your summary. Check your connection and try again.</div>';
  }
};
