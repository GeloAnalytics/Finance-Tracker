import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { formatDate, parseDate, todayString } from '../../utils/date.js';
import { peso } from '../../utils/format.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import { shiftMonth } from '../../utils/planner.js';
import type { Category } from '../../types.js';
import type { Plan, PlanItem, PlanLine } from './types.js';

const SHORT = { month: 'short', day: 'numeric' } as const;
const monthName = (month: string, options: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) =>
  parseDate(`${month}-01`).toLocaleDateString('en-US', options);

const STATUS = {
  paid: '<span class="badge badge-positive">Paid</span>',
  overdue: '<span class="badge badge-negative">Overdue</span>',
  due: '',
};

/** The month shown, kept while moving between pages. */
let month = '';

export const renderPlanner = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();
  const nextMonth = shiftMonth(todayString().slice(0, 7), 1);
  if (!month) month = nextMonth;

  container.innerHTML = `
    <div id="planner-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Budget planner</h2>
          <p class="page-subtitle">Work out a month before it arrives, with your bills and debts already in it.</p>
        </div>
        <div class="actions month-nav">
          <button type="button" class="icon-btn" data-month="-1" aria-label="Previous month">${icon('previous')}</button>
          <strong id="plan-month" aria-live="polite"></strong>
          <button type="button" class="icon-btn" data-month="1" aria-label="Next month">${icon('next')}</button>
        </div>
      </div>
      <div id="plan-body"><div class="empty-state">Loading…</div></div>
    </div>
  `;

  const root = document.getElementById('planner-root')!;
  const alive = () => root.isConnected;
  let plan: Plan | null = null;
  let categories: Category[] = [];
  let busy = false;

  const categoryName = (id: number | null) => categories.find((c) => c.id === id)?.name ?? '';
  const itemName = (item: PlanItem) => item.name || categoryName(item.category_id) || (item.kind === 'income' ? 'Income' : 'Spending');
  const periodText = (slot: number | null) => {
    const period = plan?.periods.find((p) => p.slot === slot);
    return period ? `${formatDate(period.start, SHORT)} – ${formatDate(period.end, SHORT)}` : '';
  };

  const categoryOptions = (selected: number | null) => `
    <option value="">No category</option>
    ${categories.map((c) => `<option value="${c.id}"${c.id === selected ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}`;
  const slotOptions = (kind: PlanItem['kind'], selected: number | null) => `
    <option value="">${kind === 'income' ? 'Split between paydays' : 'Across the month'}</option>
    ${(plan?.periods ?? []).map((p) => `<option value="${p.slot}"${p.slot === selected ? ' selected' : ''}>${periodText(p.slot)}</option>`).join('')}`;

  // ── Editing one line ───────────────────────────────────────────────────────
  const modal = createViewModal({
    title: 'Edit line',
    form: true,
    bodyHtml: `
      <div class="form-group" id="line-category-group">
        <label class="form-label" for="line-category">Category</label>
        <select id="line-category" class="form-select"></select>
      </div>
      <div class="form-group">
        <label class="form-label" for="line-name">Name</label>
        <input type="text" id="line-name" class="form-input" maxlength="100" />
      </div>
      <div class="form-group">
        <label class="form-label" for="line-amount">Amount</label>
        <input type="number" inputmode="decimal" id="line-amount" class="form-input" min="0.01" step="0.01" required />
      </div>
      <div class="form-group" id="line-slot-group">
        <label class="form-label" for="line-slot">Pay period</label>
        <select id="line-slot" class="form-select"></select>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    `,
  });
  let editing: PlanItem | null = null;
  const el = <T extends HTMLElement>(id: string) => modal.body.querySelector<T>(`#${id}`)!;
  const openEdit = (item: PlanItem) => {
    editing = item;
    modal.setTitle(item.kind === 'income' ? 'Edit income' : 'Edit planned spending');
    el('line-category-group').classList.toggle('hidden', item.kind === 'income');
    el('line-slot-group').classList.toggle('hidden', (plan?.periods.length ?? 1) < 2);
    el<HTMLSelectElement>('line-category').innerHTML = categoryOptions(item.category_id);
    el<HTMLInputElement>('line-name').value = item.name;
    el<HTMLInputElement>('line-amount').value = String(item.amount);
    el<HTMLSelectElement>('line-slot').innerHTML = slotOptions(item.kind, item.pay_slot);
    modal.open();
    el<HTMLInputElement>('line-amount').focus();
  };
  modal.body.addEventListener('submit', (e) => {
    e.preventDefault();
    const item = editing;
    if (!item) return;
    const name = el<HTMLInputElement>('line-name').value.trim();
    const category = item.kind === 'expense' ? Number(el<HTMLSelectElement>('line-category').value) || null : null;
    if (!name && !category) {
      showToast('Give it a name or choose a category', 'error');
      return;
    }
    void run(async () => {
      await api.updatePlanItem(item.id, {
        name,
        category_id: category,
        amount: Number(el<HTMLInputElement>('line-amount').value),
        pay_slot: Number(el<HTMLSelectElement>('line-slot').value) || null,
      });
      modal.close();
      return 'Saved';
    });
  });

  // ── Rendering ──────────────────────────────────────────────────────────────
  const stat = (label: string, value: number, note = '', tone = '') => `
    <div class="stat">
      <div class="stat-label">${label}</div>
      <div class="stat-value ${tone}">${peso(value)}</div>
      ${note ? `<div class="stat-note">${note}</div>` : ''}
    </div>`;

  const addForm = (kind: PlanItem['kind']) => `
    <form class="add-bar plan-add" data-kind="${kind}" autocomplete="off">
      ${kind === 'expense' ? `<select class="form-select" name="category" aria-label="Category">${categoryOptions(null)}</select>` : ''}
      <input type="text" class="form-input add-name" name="name" maxlength="100"
        placeholder="${kind === 'income' ? 'Salary, side job…' : 'What for (optional with a category)'}" aria-label="Name" />
      <input type="number" inputmode="decimal" class="form-input" name="amount" min="0.01" step="0.01" placeholder="Amount" aria-label="Amount" required />
      ${(plan?.periods.length ?? 1) > 1 ? `<select class="form-select" name="slot" aria-label="Pay period">${slotOptions(kind, null)}</select>` : ''}
      <button type="submit" class="btn btn-secondary">${icon('add')}Add</button>
    </form>`;

  const actions = (item: PlanItem) => `
    <button type="button" class="icon-btn" data-edit="${item.id}" aria-label="Edit ${escapeHtml(itemName(item))}" title="Edit">${icon('edit', 16)}</button>
    <button type="button" class="icon-btn danger" data-delete="${item.id}" aria-label="Delete ${escapeHtml(itemName(item))}" title="Delete">${icon('trash', 16)}</button>`;

  const itemRow = (item: PlanItem) => {
    // What the category has taken so far, shown once the month is under way.
    const usage = plan!.started && item.category_id !== null
      ? plan!.categories.find((c) => c.category_id === item.category_id) : undefined;
    const bills = item.category_id !== null ? plan!.categories.find((c) => c.category_id === item.category_id)?.bills ?? 0 : 0;
    const share = usage && usage.planned > 0 ? Math.min(100, (usage.actual / usage.planned) * 100) : 0;
    const meta = [
      item.name && item.category_id !== null ? escapeHtml(categoryName(item.category_id)) : '',
      item.pay_slot !== null && plan!.periods.length > 1 ? periodText(item.pay_slot) : '',
      usage ? `${peso(usage.actual)} spent in this category` : '',
    ].filter(Boolean);
    return `
      <div class="plan-line">
        <div class="plan-main">
          <div class="row-title">${escapeHtml(itemName(item))}</div>
          ${meta.length ? `<div class="row-meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>` : ''}
          ${usage ? `<div class="progress task-progress"><span class="${usage.actual > usage.planned ? 'over' : ''}" style="width: ${share}%"></span></div>` : ''}
          ${bills > 0 ? `<div class="row-meta plan-warning">Bills above already add ${peso(bills)} in ${escapeHtml(categoryName(item.category_id))}. Plan here only what comes on top.</div>` : ''}
        </div>
        <span class="amount">${peso(item.amount)}</span>
        <div class="row-end">${actions(item)}</div>
      </div>`;
  };

  const lineRow = (line: PlanLine) => {
    const key = `${line.source}:${line.ref_id}`;
    const meta = [
      line.date ? formatDate(line.date, SHORT) : 'No due day',
      line.kind === 'debt' ? 'Debt payment' : line.kind === 'to_buy' ? 'To buy' : 'Bill',
      line.category_id !== null ? escapeHtml(categoryName(line.category_id)) : '',
    ].filter(Boolean);
    return `
      <div class="plan-line ${line.excluded ? 'excluded' : ''}">
        <div class="plan-main">
          <div class="row-title">${escapeHtml(line.name)}</div>
          <div class="row-meta">${meta.map((m) => `<span>${m}</span>`).join('')}${STATUS[line.status]}${line.excluded ? '<span class="badge badge-muted">Not counted</span>' : ''}</div>
        </div>
        <span class="amount">${peso(line.amount)}</span>
        <div class="row-end">
          <button type="button" class="btn btn-ghost btn-sm" data-exclude="${key}" aria-pressed="${line.excluded}" aria-label="${line.excluded ? 'Count' : 'Leave out'} ${escapeHtml(line.name)}">${line.excluded ? 'Count it' : 'Leave out'}</button>
        </div>
      </div>`;
  };

  const periodsCard = (p: Plan) => p.periods.length < 2 ? '' : `
    <section class="card">
      <div class="card-head"><h3>By pay period</h3></div>
      <div class="rows">
        ${p.periods.map((period) => `
          <div class="plan-line">
            <div class="plan-main">
              <div class="row-title">${periodText(period.slot)}</div>
              <div class="row-meta"><span>In ${peso(period.income)}</span><span>Bills ${peso(period.bills)}</span><span>Spending ${peso(period.spending)}</span></div>
            </div>
            <span class="amount ${period.left < 0 ? 'negative' : ''}">${period.left < 0 ? `${peso(-period.left)} short` : `${peso(period.left)} left`}</span>
          </div>`).join('')}
      </div>
    </section>`;

  const soFarCard = (p: Plan) => !p.actual ? '' : `
    <section class="card">
      <div class="card-head"><h3>So far</h3></div>
      <div class="stat-row pairs">
        ${stat('Income received', p.actual.income, `of ${peso(p.totals.income)} expected`)}
        ${stat('Bills paid', p.actual.bills_paid, `of ${peso(p.totals.bills)}`)}
        ${stat('Other spending', p.actual.spending, `of ${peso(p.totals.spending)} planned`)}
        ${stat('Not in the plan', p.actual.unplanned, 'spending in categories you did not plan')}
      </div>
    </section>`;

  const render = () => {
    if (!alive() || !plan) return;
    const p = plan;
    const items = (kind: PlanItem['kind']) => p.items.filter((i) => i.kind === kind);
    const range = p.paydays.length ? ` · ${formatDate(p.from, SHORT)} – ${formatDate(p.to, SHORT)}` : '';
    root.querySelector('#plan-month')!.textContent = monthName(p.month);
    const previous = monthName(shiftMonth(p.month, -1), { month: 'long' });
    const spendsByCategory = items('expense').some((i) => i.category_id !== null);
    const unpaid = p.unpaid_earlier.count;

    root.querySelector('#plan-body')!.innerHTML = `
      <div class="stack">
        <div class="stat-row pairs">
          ${stat('Expected income', p.totals.income, `${monthName(p.month, { month: 'long' })}${range}`)}
          ${stat('Bills & debts', p.totals.bills)}
          ${stat('Planned spending', p.totals.spending)}
          ${stat(p.totals.left < 0 ? 'Short by' : 'Left over', Math.abs(p.totals.left),
            p.totals.left < 0 ? 'The plan needs more than comes in' : 'Not yet given a job', p.totals.left < 0 ? 'negative' : 'positive')}
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary" data-do="fill">${icon('sliders')}Fill from my records</button>
          ${p.previous_items ? `<button type="button" class="btn btn-ghost" data-do="copy">Copy ${previous}</button>` : ''}
          ${spendsByCategory && p.to >= todayString() ? '<button type="button" class="btn btn-ghost" data-do="limits">Use as budget limits</button>' : ''}
        </div>
        ${periodsCard(p)}
        <section class="card">
          <div class="card-head"><h3>Expected income</h3><span class="amount">${peso(p.totals.income)}</span></div>
          <div class="rows">${items('income').map(itemRow).join('') || '<div class="empty-state">No income planned yet.</div>'}</div>
          ${addForm('income')}
        </section>
        <section class="card">
          <div class="card-head"><h3>Bills &amp; debts</h3><a class="btn btn-ghost btn-sm" href="#bills">Manage bills</a></div>
          <div class="rows">${p.lines.map(lineRow).join('') || '<div class="empty-state">Nothing due this month. Bills with a due date appear here by themselves.</div>'}</div>
          ${unpaid ? `<p class="form-hint plan-warning">${unpaid} overdue ${unpaid === 1 ? 'bill' : 'bills'} from before, ${peso(p.unpaid_earlier.total)}, not counted here.</p>` : ''}
          ${p.undated ? `<p class="form-hint">${p.undated} unpaid ${p.undated === 1 ? 'item has' : 'items have'} no due date, so no month counts ${p.undated === 1 ? 'it' : 'them'}.</p>` : ''}
        </section>
        <section class="card">
          <div class="card-head"><h3>Planned spending</h3><span class="amount">${peso(p.totals.spending)}</span></div>
          <div class="rows">${items('expense').map(itemRow).join('') || '<div class="empty-state">Nothing planned yet. Add food, transport and the rest.</div>'}</div>
          ${addForm('expense')}
        </section>
        ${soFarCard(p)}
      </div>`;
  };

  const load = async () => {
    const wanted = month;
    root.querySelector('#plan-month')!.textContent = monthName(wanted);
    try {
      const [found, expense] = await Promise.all([api.getPlan(wanted), api.getCategories('expense')]);
      // Another month may have been chosen while this one was on its way.
      if (!alive() || wanted !== month) return;
      plan = found;
      categories = expense;
      render();
    } catch {
      showToast('Failed to load the plan', 'error');
    }
  };

  /** Makes one change and reloads; a second press is ignored until it is done. */
  async function run(change: () => Promise<string | void>) {
    if (busy) return;
    busy = true;
    try {
      const message = await change();
      if (message) showToast(message, 'success');
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Something went wrong', 'error');
    } finally {
      busy = false;
    }
  }

  // ── Actions ────────────────────────────────────────────────────────────────
  root.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!button || !root.contains(button)) return;
    if (button.dataset.month) {
      month = shiftMonth(month, Number(button.dataset.month));
      void load();
      return;
    }
    if (!plan) return;
    const current = plan;
    const item = current.items.find((i) => i.id === Number(button.dataset.edit ?? button.dataset.delete));
    if (button.dataset.edit && item) {
      openEdit(item);
    } else if (button.dataset.delete && item) {
      if (!confirm(`Remove "${itemName(item)}" from the plan?`)) return;
      void run(async () => {
        await api.deletePlanItem(item.id);
        return 'Removed';
      });
    } else if (button.dataset.exclude) {
      const [source, id] = button.dataset.exclude.split(':') as [PlanLine['source'], string];
      const line = current.lines.find((l) => l.source === source && l.ref_id === Number(id));
      if (!line) return;
      void run(async () => {
        await api.setPlanExcluded({ month: current.month, source, ref_id: line.ref_id, excluded: !line.excluded });
      });
    } else if (button.dataset.do === 'fill') {
      void run(async () => {
        const { added } = await api.fillPlan(current.month);
        return added ? `Added ${added} ${added === 1 ? 'line' : 'lines'} from your records` : 'Nothing new to add from your records';
      });
    } else if (button.dataset.do === 'copy') {
      void run(async () => {
        const { added } = await api.copyPlan(current.month);
        return added ? `Copied ${added} ${added === 1 ? 'line' : 'lines'}` : 'This month already has those lines';
      });
    } else if (button.dataset.do === 'limits') {
      const warning = `Set budget limits for ${monthName(current.month)} from this plan? They include the bills in the same category, and replace limits already set for those categories.`;
      if (!confirm(warning)) return;
      void run(async () => {
        const { categories: count } = await api.applyPlanLimits(current.month);
        return count ? `Budget limits set for ${count} ${count === 1 ? 'category' : 'categories'}` : 'There were no limits to set';
      });
    }
  });

  root.addEventListener('submit', (e) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>('.plan-add');
    if (!form || !plan) return;
    e.preventDefault();
    const current = plan;
    const data = new FormData(form);
    const kind = form.dataset.kind as PlanItem['kind'];
    const category = Number(data.get('category')) || null;
    let name = String(data.get('name') ?? '').trim();
    if (!name && !category) {
      if (kind === 'expense') {
        showToast('Give it a name or choose a category', 'error');
        return;
      }
      name = 'Salary';
    }
    void run(async () => {
      await api.createPlanItem({
        month: current.month, kind, name, category_id: category,
        amount: Number(data.get('amount')), pay_slot: Number(data.get('slot')) || null,
      });
    });
  });

  await load();
};
