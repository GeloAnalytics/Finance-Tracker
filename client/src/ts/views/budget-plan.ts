// The planning part of the Budget page: the figures for the pay period on show,
// both halves of its month, the money coming in and what is due.
import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, todayString } from '../utils/date.js';
import { periodLabel } from '../utils/paydays.js';
import { shareFor, type Plan, type PlanItem, type PlanLine, type PlanPeriodTotals } from '../utils/planner.js';
import { icon } from '../icons.js';
import { peso } from '../utils/format.js';

const short = { month: 'short', day: 'numeric' } as const;
const STATUS = {
  paid: '<span class="badge badge-positive">Paid</span>',
  overdue: '<span class="badge badge-negative">Overdue</span>',
  due: '',
};

export const periodOnShow = (plan: Plan): PlanPeriodTotals => plan.periods[plan.slot - 1];

/** The part of a line that falls to the period on show. */
const shareOf = (plan: Plan, line: PlanLine) => shareFor(line.amount, line.slot, plan.slot, plan.periods.length);

/** The bills due in the period on show, by the category their payment goes to. */
export function billsByCategory(plan: Plan): Map<number, number> {
  const totals = new Map<number, number>();
  for (const line of plan.lines) {
    if (line.excluded || line.category_id === null) continue;
    totals.set(line.category_id, (totals.get(line.category_id) ?? 0) + shareOf(plan, line));
  }
  return totals;
}

export const planCards = `
  <section class="stat-row pairs" id="plan-stats" aria-live="polite"></section>
  <section class="card hidden" id="plan-month"></section>
  <div class="split">
    <section class="card" id="plan-income"><div class="empty-state">Loading…</div></section>
    <section class="card" id="plan-bills"><div class="empty-state">Loading…</div></section>
  </div>
`;

export function mountPlanCards(onPickPeriod: (date: string) => void, onChange: () => Promise<void>) {
  let plan: Plan | null = null;
  // The income line being changed, if any.
  let editing: number | null = null;
  const el = (id: string) => document.getElementById(id)!;

  const stat = (label: string, value: string, note: string, tone = '') => `
    <div class="stat">
      <div class="stat-label">${label}</div>
      <div class="stat-value ${tone}">${value}</div>
      <div class="stat-note">${note}</div>
    </div>`;

  const renderStats = (shown: Plan, freeToSpend: number | null) => {
    const period = periodOnShow(shown);
    const over = period.end < todayString();
    const coming = period.estimated && !period.received
      ? 'Expected from your last salary'
      : over || (period.received && period.received >= period.income) ? 'Received'
        : period.received ? `${peso(period.received)} received so far`
          : period.income ? 'Expected' : 'Add it under “Money coming in”';
    const due = shown.lines.filter((l) => !l.excluded && shareOf(shown, l) > 0).length;
    el('plan-stats').innerHTML = [
      stat('Coming in', peso(period.income), coming),
      stat('Bills &amp; debts', peso(period.bills), due ? `${due} due` : 'Nothing due'),
      stat('Category limits', peso(period.everyday), period.everyday ? 'Besides the bills counted here' : 'Set them below to plan the rest'),
      stat(
        period.left < 0 ? 'Short by' : over ? 'Left over' : 'Left to budget',
        peso(Math.abs(period.left)),
        freeToSpend === null ? 'After bills and limits' : `${peso(freeToSpend)} free to spend today`,
        period.left < 0 ? 'negative' : 'positive',
      ),
    ].join('');
  };

  const renderMonth = (shown: Plan) => {
    const card = el('plan-month');
    card.classList.toggle('hidden', shown.periods.length < 2);
    if (shown.periods.length < 2) return;
    const [year, month] = shown.month.split('-').map(Number);
    const name = new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const left = shown.periods.reduce((total, p) => total + p.left, 0);
    card.innerHTML = `
      <div class="card-head">
        <h3>${name}</h3>
        <span class="amount ${left < 0 ? 'negative' : ''}">${peso(Math.abs(left))} ${left < 0 ? 'short' : 'left'} in all</span>
      </div>
      <div class="rows">
        ${shown.periods.map((p) => `
          <button type="button" class="plan-period" data-date="${p.start}" aria-current="${p.slot === shown.slot}">
            <span class="plan-main">
              <span class="row-title">${periodLabel({ ...p, paydays: shown.paydays })}</span>
              <span class="row-meta">${peso(p.income)} in · ${peso(p.bills)} bills · ${peso(p.everyday)} limits</span>
            </span>
            <span class="amount ${p.left < 0 ? 'negative' : 'positive'}">${p.left < 0 ? '−' : ''}${peso(Math.abs(p.left))}</span>
          </button>`).join('')}
      </div>
    `;
  };

  const billLine = (shown: Plan, line: PlanLine) => {
    const amount = shareOf(shown, line);
    const when = line.date ? `Due ${formatDate(line.date, short)}` : 'No due date';
    return `
      <div class="plan-line ${line.excluded ? 'excluded' : ''}">
        <div class="plan-main">
          <div class="row-title">${escapeHtml(line.name)} ${STATUS[line.status]}</div>
          <div class="row-meta">
            <span>${line.kind === 'debt' ? 'Debt minimum' : line.kind === 'to_buy' ? 'To buy' : 'Bill'}</span>
            <span>${when}</span>
            ${line.slot === null && shown.periods.length > 1 ? `<span>${peso(line.amount)} shared between pay periods</span>` : ''}
          </div>
        </div>
        <span class="amount">${peso(amount)}</span>
        <div class="row-end">
          <button type="button" class="btn btn-ghost btn-sm" data-leave="${line.source}:${line.ref_id}:${line.month}" data-excluded="${line.excluded}"
            aria-label="${line.excluded ? 'Count' : 'Leave out'} ${escapeHtml(line.name)}">${line.excluded ? 'Count it' : 'Leave out'}</button>
        </div>
      </div>`;
  };

  const renderBills = (shown: Plan) => {
    // A shared line too small to reach this period is not listed.
    const lines = shown.lines.filter((l) => shareOf(shown, l) > 0);
    el('plan-bills').innerHTML = `
      <div class="card-head">
        <h3>Bills &amp; debts due</h3>
        <a class="btn btn-ghost btn-sm" href="#bills">Manage bills</a>
      </div>
      <div class="rows">
        ${lines.length ? lines.map((l) => billLine(shown, l)).join('') : '<div class="empty-state">Nothing due in this period.</div>'}
      </div>
      ${shown.undated ? `<p class="form-hint">${shown.undated} bill${shown.undated === 1 ? ' has' : 's have'} no due date, so ${shown.undated === 1 ? 'it is' : 'they are'} not counted.</p>` : ''}
    `;
  };

  const itemsOnShow = (shown: Plan) => shown.items
    .map((item) => ({ item, amount: shareFor(item.amount, item.pay_slot, shown.slot, shown.periods.length) }))
    .filter((row) => row.amount > 0);

  const incomeLine = (shown: Plan, { item, amount }: { item: PlanItem; amount: number }) => `
    <div class="plan-line">
      <div class="plan-main">
        <div class="row-title">${escapeHtml(item.name)}</div>
        <div class="row-meta">
          <span>Expected</span>
          ${amount === (item.whole ?? item.amount) ? '' : `<span>${peso(item.whole ?? item.amount)} shared between pay periods</span>`}
        </div>
      </div>
      <span class="amount">${peso(amount)}</span>
      <div class="row-end">
        <button type="button" class="icon-btn" data-edit="${item.id}" aria-label="Edit ${escapeHtml(item.name)}" title="Edit">${icon('edit')}</button>
        <button type="button" class="icon-btn danger" data-delete="${item.id}" aria-label="Delete ${escapeHtml(item.name)}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`;

  const renderIncome = (shown: Plan) => {
    const period = periodOnShow(shown);
    const over = period.end < todayString();
    const rows = over ? [] : itemsOnShow(shown);
    const estimate = period.estimated ? `
      <div class="plan-line">
        <div class="plan-main">
          <div class="row-title">Salary</div>
          <div class="row-meta"><span>${period.salary ? 'The rest of it, as last time' : 'The same as last time'}</span></div>
        </div>
        <span class="amount">${peso(period.estimated)}</span>
        <div class="row-end">
          <button type="button" class="icon-btn" data-estimate="${period.salary + period.estimated}" aria-label="Change the expected salary" title="Change">${icon('edit')}</button>
        </div>
      </div>` : '';
    const received = period.received ? `
      <div class="plan-line">
        <div class="plan-main"><div class="row-title">Received in this period</div></div>
        <span class="amount positive">${peso(period.received)}</span>
      </div>` : '';
    el('plan-income').innerHTML = `
      <div class="card-head"><h3>Money coming in</h3></div>
      <div class="rows">
        ${estimate}${rows.map((row) => incomeLine(shown, row)).join('')}${received}
        ${estimate || rows.length || received ? '' : `<div class="empty-state">${over ? 'No income was recorded.' : 'Nothing expected yet.'}</div>`}
      </div>
      ${over ? '' : `
        <form class="plan-add actions" id="income-form">
          <input class="form-input add-name" name="name" maxlength="100" placeholder="Salary, freelance, allowance…" aria-label="Where it comes from" required>
          <input class="form-input" name="amount" type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="Amount (₱)" aria-label="Amount" required>
          <button type="submit" class="btn btn-secondary" id="income-save">Add</button>
          <button type="button" class="btn btn-ghost hidden" id="income-cancel">Cancel</button>
        </form>
        <p class="form-hint">A line named Salary takes the place of the expected salary; anything else is added to it.</p>
      `}
    `;
  };

  /** Fills the income form, to change a line or to type over the estimate. */
  const fillForm = (name: string, amount: number, id: number | null) => {
    const form = el('income-form') as HTMLFormElement;
    editing = id;
    (form.elements.namedItem('name') as HTMLInputElement).value = name;
    (form.elements.namedItem('amount') as HTMLInputElement).value = String(amount);
    el('income-save').textContent = 'Save';
    el('income-cancel').classList.remove('hidden');
    (form.elements.namedItem('amount') as HTMLInputElement).focus();
  };

  const run = async (work: () => Promise<unknown>, failed: string) => {
    try {
      await work();
      await onChange();
    } catch (err: any) {
      showToast(err.message || failed, 'error');
    }
  };

  el('plan-month').addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-date]');
    if (row) onPickPeriod(row.dataset.date!);
  });

  el('plan-bills').addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-leave]');
    if (!button || !plan) return;
    const [source, id, month] = button.dataset.leave!.split(':');
    button.disabled = true;
    void run(() => api.setPlanExcluded({
      month, source: source as 'bill' | 'debt', ref_id: Number(id), excluded: button.dataset.excluded !== 'true',
    }), 'Failed to save that');
  });

  el('plan-income').addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!button || !plan) return;
    const { edit, delete: remove, estimate } = button.dataset;
    if (estimate) fillForm('Salary', Number(estimate), null);
    else if (edit) {
      const item = plan.items.find((i) => i.id === Number(edit));
      if (item) fillForm(item.name, item.whole ?? item.amount, item.id);
    } else if (remove) {
      if (confirm('Remove this expected income?')) void run(() => api.deletePlanItem(Number(remove)), 'Failed to remove the line');
    } else if (button.id === 'income-cancel') {
      editing = null;
      renderIncome(plan);
    }
  });

  el('plan-income').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
    const amount = Number((form.elements.namedItem('amount') as HTMLInputElement).value);
    if (!name || !(amount > 0) || !plan) {
      showToast('Give it a name and an amount above ₱0', 'error');
      return;
    }
    const save = el('income-save') as HTMLButtonElement;
    save.disabled = true;
    const { month, slot, paydays } = plan;
    await run(async () => {
      if (editing === null) await api.createPlanItem({ month, name, amount, pay_slot: paydays.length ? slot : null });
      else await api.updatePlanItem(editing, { name, amount });
      editing = null;
    }, 'Failed to save the income');
    save.disabled = false;
  });

  return {
    /** `freeToSpend` is today's figure, given only for the period under way. */
    show(next: Plan, freeToSpend: number | null) {
      plan = next;
      editing = null;
      renderStats(next, freeToSpend);
      renderMonth(next);
      renderIncome(next);
      renderBills(next);
    },
  };
}
