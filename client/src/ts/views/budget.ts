import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { addDays, todayString } from '../utils/date.js';
import { openPaydayDialog, periodLabel } from '../utils/paydays.js';
import { icon } from '../icons.js';
import { peso } from '../utils/format.js';
import { categoryShortcut, openCategoryManager, wireCategoryShortcut } from '../utils/category-manager.js';
import { removeViewModals } from '../utils/view-modal.js';
import { mountSetAside } from './set-aside.js';
import type { Budget, BudgetAllocation, BudgetGroupKey, Category, PayPeriod } from '../types.js';

const GROUP_META: Record<BudgetGroupKey, { label: string; color: string }> = {
  needs: { label: 'Needs', color: 'var(--color-group-needs)' },
  wants: { label: 'Wants', color: 'var(--color-group-wants)' },
  tithes: { label: 'Tithes', color: 'var(--color-group-tithes)' },
  savings: { label: 'Savings', color: 'var(--color-group-savings)' },
  debt_payments: { label: 'Debt payments', color: 'var(--color-group-debt)' },
};

const ALL_GROUPS: BudgetGroupKey[] = ['needs', 'wants', 'tithes', 'savings', 'debt_payments'];

export const renderBudget = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Budget</h2>
        <p class="page-subtitle">Split your income into groups, then cap each category.</p>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-secondary" id="btn-paydays">${icon('edit')}Paydays</button>
        <button type="button" class="btn btn-secondary" id="btn-categories">${icon('tags')}Categories</button>
        <button type="button" class="btn btn-secondary" id="btn-configure-allocation">${icon('sliders')}Allocations</button>
      </div>
    </div>

    <section class="stat-row" id="budget-stats">
      <div class="stat"><div class="stat-label">Income to budget</div><div class="stat-value" id="budget-income">…</div><div class="stat-note" id="budget-income-note">Received in the last 30 days</div></div>
      <div class="stat"><div class="stat-label">Total of limits</div><div class="stat-value" id="budget-total">…</div><div class="stat-note" id="budget-total-note">Chosen month</div></div>
      <div class="stat"><div class="stat-label">Over budget</div><div class="stat-value" id="budget-over">—</div><div class="stat-note">Categories</div></div>
      <div class="stat"><div class="stat-label">Free to spend</div><div class="stat-value" id="budget-free">…</div><div class="stat-note" id="budget-reserved">Balance less what is reserved</div></div>
    </section>

    <section class="card" id="allocation-summary-card">
      <div class="card-head">
        <h3>Allocations</h3>
        <span id="alloc-total-pct" class="amount"></span>
      </div>
      <div id="allocation-bar" class="allocation-bar"></div>
      <div id="allocation-legend" class="legend"></div>
    </section>

    <section class="card">
      <div class="card-head">
        <h3>Category limits</h3>
        <div class="actions month-nav">
          <button type="button" class="icon-btn" id="btn-prev-month" aria-label="Previous period" title="Previous">${icon('previous')}</button>
          <span id="budget-period" class="amount"></span>
          <button type="button" class="icon-btn" id="btn-next-month" aria-label="Next period" title="Next">${icon('next')}</button>
        </div>
        <div class="actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-budget">Copy previous</button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-suggest-budget">Suggest amounts</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-add-limit">${icon('add', 16)}Add limit</button>
        </div>
      </div>
      <div id="budget-suggestion" class="stat hidden" style="margin-bottom: var(--space-md); background: var(--color-paper);"></div>
      <div id="budget-list" class="rows"><div class="empty-state">Loading budgets…</div></div>
    </section>

    <section class="card" id="set-aside-card"></section>
  `;
  removeViewModals();

  document.getElementById('alloc-modal-overlay')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="alloc-modal-overlay">
      <div class="modal-content" role="dialog" aria-label="Allocations">
        <div class="modal-header">
          <h3 class="modal-title">Allocations</h3>
          <button type="button" class="icon-btn" id="alloc-modal-close" aria-label="Close">${icon('close')}</button>
        </div>
        <div class="modal-body">
          <p class="muted">Choose 3 to 5 groups. The percentages must total 100.</p>
          <div id="alloc-group-selector" class="chips"></div>
          <div id="alloc-sliders" class="form"></div>
          <div class="card-head" style="margin: 0;">
            <span id="alloc-sum-display" class="amount"></span>
            <div class="actions">
              <button type="button" class="btn btn-ghost btn-sm" id="alloc-auto-balance">Auto-balance</button>
              <button type="button" class="btn btn-primary" id="alloc-save">Save</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `);
  const allocOverlay = document.getElementById('alloc-modal-overlay')!;

  // Limit modal lives on <body>, like the other add/edit dialogs.
  document.getElementById('budget-limit-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="budget-limit-modal">
      <div class="modal-content" role="dialog" aria-labelledby="budget-limit-title">
        <div class="modal-header">
          <h3 class="modal-title" id="budget-limit-title">Add limit</h3>
          <button type="button" class="icon-btn" id="budget-limit-close" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="budget-limit-form" class="modal-body">
          <div class="form-group">
            <label class="form-label" for="budget-limit-category">Category</label>
            <select class="form-select" id="budget-limit-category" required></select>
            ${categoryShortcut()}
          </div>
          <div class="form-group">
            <label class="form-label" for="budget-limit-amount" id="budget-limit-amount-label">Monthly limit (₱)</label>
            <input type="number" inputmode="decimal" class="form-input" id="budget-limit-amount" step="0.01" min="0.01" placeholder="0.00" required>
          </div>
          <label class="check-line">
            <input type="checkbox" id="budget-limit-rollover">
            <span id="budget-limit-rollover-label">Carry what is left over into next month</span>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="budget-limit-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="budget-limit-save">Save limit</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // ── State ────────────────────────────────────────────────────────────────
  let currentAllocations: BudgetAllocation[] = [];
  let currentBudgets: Budget[] = [];
  // Any day in the period on show; the reply says where that period starts and ends.
  let viewDate = todayString();
  let period: PayPeriod | null = null;
  const byPay = () => !!period?.paydays.length;
  const showPeriod = (shown: PayPeriod) => {
    period = shown;
    const set = (id: string, text: string) => { document.getElementById(id)!.textContent = text; };
    set('budget-period', periodLabel(shown));
    set('budget-income-note', byPay() ? 'Received this pay period' : 'Received in the last 30 days');
    set('budget-total-note', byPay() ? 'Chosen pay period' : 'Chosen month');
    set('budget-limit-amount-label', byPay() ? 'Limit for each pay period (₱)' : 'Monthly limit (₱)');
    set('budget-limit-rollover-label', `Carry what is left over into the next ${byPay() ? 'pay period' : 'month'}`);
  };

  // ── Helpers ──────────────────────────────────────────────────────────────
  const fmt = peso;

  const renderAllocationBar = (allocs: BudgetAllocation[]) => {
    const bar = document.getElementById('allocation-bar')!;
    const legend = document.getElementById('allocation-legend')!;
    const totalEl = document.getElementById('alloc-total-pct')!;

    const total = allocs.reduce((s, a) => s + a.percentage, 0);
    totalEl.textContent = `${total.toFixed(1)}%`;
    totalEl.style.color = Math.abs(total - 100) < 0.1 ? 'var(--color-positive)' : 'var(--color-negative)';

    bar.innerHTML = allocs.map(a => {
      const m = GROUP_META[a.group_key];
      return `<div style="width:${a.percentage}%; background:${m.color};" title="${m.label} ${a.percentage}%"></div>`;
    }).join('');

    legend.innerHTML = allocs.map(a => {
      const m = GROUP_META[a.group_key];
      return `<span class="legend-item"><span class="dot" style="background:${m.color};"></span>${m.label} <strong>${a.percentage}%</strong></span>`;
    }).join('');
  };

  // ── Load Allocation ──────────────────────────────────────────────────────
  const loadAllocation = async () => {
    try {
      const res = await api.getBudgetAllocation();
      currentAllocations = res.allocations || [];
      renderAllocationBar(currentAllocations);
    } catch {
      /* use empty */
    }
  };

  // ── Load Budgets ─────────────────────────────────────────────────────────
  const loadBudgets = async () => {
    try {
      const [data, summary] = await Promise.all([api.getBudgets(viewDate), api.getDashboard().catch(() => null)]);
      const list = document.getElementById('budget-list');
      const incomeEl = document.getElementById('budget-income');
      const totalEl = document.getElementById('budget-total');
      const overEl = document.getElementById('budget-over');
      if (!list || !incomeEl || !totalEl || !overEl) return; // navigated away

      currentBudgets = data.data ?? [];
      showPeriod(data.period);
      incomeEl.textContent = summary ? fmt(summary.budget_income) : 'N/A';
      totalEl.textContent = fmt(data.total_budget ?? 0);
      document.getElementById('budget-free')!.textContent = summary ? fmt(summary.free_to_spend) : 'N/A';
      document.getElementById('budget-reserved')!.textContent =
        summary ? `${fmt(summary.reserved.total)} is reserved` : 'Balance less what is reserved';

      if (currentBudgets.length === 0) {
        list.innerHTML = `<div class="empty-state">No limits for this ${byPay() ? 'pay period' : 'month'}. Use “Add limit”, or “Copy previous”.</div>`;
        overEl.textContent = '—';
        return;
      }

      let overCount = 0;
      list.innerHTML = currentBudgets.map((b: Budget) => {
        const spent = b.spent ?? 0;
        const carried = b.carried ?? 0;
        const available = b.amount + carried;
        const percent = available > 0 ? Math.min(100, (spent / available) * 100) : spent > 0 ? 100 : 0;
        const over = spent > available + 0.005;
        if (over) overCount++;
        const group = b.budget_group as BudgetGroupKey | null;
        const groupLabel = group ? (GROUP_META[group]?.label ?? group) : '';
        return `
          <div class="meter">
            <div class="meter-head">
              <div>
                <div class="row-title">${escapeHtml(b.category_icon ?? '')} ${escapeHtml(b.category_name)} ${over ? '<span class="badge badge-negative">Over budget</span>' : ''}</div>
                <div class="row-meta">
                  <span>${escapeHtml(groupLabel)}</span>
                  <span>${fmt(Math.max(available - spent, 0))} left</span>
                  ${carried > 0 ? `<span>includes ${fmt(carried)} carried over</span>` : ''}
                  ${b.rollover ? '<span>carries forward</span>' : ''}
                </div>
              </div>
              <div class="row-end">
                <span class="amount ${over ? 'negative' : ''}">${fmt(spent)} <span class="muted">of ${fmt(available)}</span></span>
                <button type="button" class="icon-btn btn-edit-limit" data-category="${b.category_id}" aria-label="Edit limit" title="Edit">${icon('edit')}</button>
                ${b.id === null ? '' : `<button type="button" class="icon-btn danger btn-delete-limit" data-id="${b.id}" aria-label="Delete limit" title="Delete">${icon('trash')}</button>`}
              </div>
            </div>
            <div class="progress"><span class="${over ? 'over' : ''}" style="width:${percent}%;"></span></div>
          </div>
        `;
      }).join('');
      overEl.textContent = String(overCount);
      overEl.style.color = overCount > 0 ? 'var(--color-negative)' : 'var(--color-positive)';

      list.querySelectorAll<HTMLButtonElement>('.btn-edit-limit').forEach(btn => {
        btn.addEventListener('click', () => {
          const budget = currentBudgets.find(b => b.category_id === Number(btn.dataset.category));
          if (budget) openLimitModal(budget);
        });
      });
      list.querySelectorAll<HTMLButtonElement>('.btn-delete-limit').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm('Delete this budget limit?')) return;
          try {
            await api.deleteBudget(Number(btn.dataset.id));
            showToast('Limit deleted', 'success');
            await loadBudgets();
          } catch {
            showToast('Failed to delete limit', 'error');
          }
        });
      });
    } catch (err) {
      console.error(err);
      showToast('Failed to load budgets', 'error');
    }
  };

  // ── Add / Edit Limit ─────────────────────────────────────────────────────
  const limitModal = document.getElementById('budget-limit-modal')!;
  const limitCategory = document.getElementById('budget-limit-category') as HTMLSelectElement;
  const limitAmount = document.getElementById('budget-limit-amount') as HTMLInputElement;
  const limitSave = document.getElementById('budget-limit-save') as HTMLButtonElement;
  const limitRollover = document.getElementById('budget-limit-rollover') as HTMLInputElement;

  const fillLimitCategories = async () => {
    const categories: Category[] = await api.getCategories();
    limitCategory.innerHTML = '<option value="">Select a category</option>' + categories
      .filter(c => c.type !== 'income')
      .map(c => `<option value="${c.id}">${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</option>`)
      .join('');
  };
  wireCategoryShortcut(limitCategory, async () => {
    await fillLimitCategories();
    void loadBudgets();
  });

  const openLimitModal = async (budget?: Budget) => {
    try {
      await fillLimitCategories();
    } catch {
      showToast('Failed to load categories', 'error');
      return;
    }
    document.getElementById('budget-limit-title')!.textContent = budget ? 'Edit limit' : 'Add limit';
    limitCategory.value = budget ? String(budget.category_id) : '';
    limitCategory.disabled = !!budget;
    // The category of an existing limit is fixed.
    limitCategory.parentElement!.querySelector('[data-manage-categories]')!.classList.toggle('hidden', !!budget);
    limitAmount.value = budget && budget.id !== null ? String(budget.amount) : '';
    limitRollover.checked = !!budget?.rollover;
    limitModal.classList.remove('hidden');
    (budget ? limitAmount : limitCategory).focus();
  };

  const closeLimitModal = () => limitModal.classList.add('hidden');
  document.getElementById('btn-add-limit')?.addEventListener('click', () => void openLimitModal());
  document.getElementById('budget-limit-close')?.addEventListener('click', closeLimitModal);
  document.getElementById('budget-limit-cancel')?.addEventListener('click', closeLimitModal);
  limitModal.addEventListener('click', e => { if (e.target === limitModal) closeLimitModal(); });

  document.getElementById('budget-limit-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const categoryId = Number(limitCategory.value);
    const amount = Number(limitAmount.value);
    if (!categoryId || !(amount > 0)) {
      showToast('Choose a category and an amount above ₱0', 'error');
      return;
    }
    limitSave.disabled = true;
    try {
      // A category has one limit a period, so this also edits.
      await api.createBudget({ category_id: categoryId, amount, date: viewDate, rollover: limitRollover.checked });
      closeLimitModal();
      showToast('Limit saved', 'success');
      await loadBudgets();
    } catch (err: any) {
      showToast(err.message || 'Failed to save limit', 'error');
    } finally {
      limitSave.disabled = false;
    }
  });

  // ── Period, paydays and set-aside money ──────────────────────────────────
  const changePeriod = (step: -1 | 1) => {
    if (!period) return;
    viewDate = step < 0 ? addDays(period.start, -1) : addDays(period.end, 1);
    period = null; // until the new one loads, so a second press is not counted twice
    suggestionEl().classList.add('hidden');
    void loadBudgets();
  };
  document.getElementById('btn-prev-month')?.addEventListener('click', () => changePeriod(-1));
  document.getElementById('btn-next-month')?.addEventListener('click', () => changePeriod(1));
  document.getElementById('btn-paydays')?.addEventListener('click', () => {
    if (period) openPaydayDialog(period.paydays, () => void renderBudget());
  });

  document.getElementById('btn-copy-budget')?.addEventListener('click', async () => {
    try {
      const { copied } = await api.copyBudgets(viewDate);
      showToast(copied ? `Copied ${copied} limit${copied === 1 ? '' : 's'}` : 'Nothing earlier to copy', copied ? 'success' : 'info');
      await loadBudgets();
    } catch {
      showToast('Failed to copy limits', 'error');
    }
  });

  const setAside = mountSetAside(document.getElementById('set-aside-card')!, () => void loadBudgets());

  // ── Allocation Config Modal ──────────────────────────────────────────────
  let selectedGroups: Set<BudgetGroupKey> = new Set();
  let sliderValues: Partial<Record<BudgetGroupKey, number>> = {};

  const openModal = () => {
    selectedGroups = new Set(currentAllocations.map(a => a.group_key));
    sliderValues = Object.fromEntries(currentAllocations.map(a => [a.group_key, a.percentage]));
    if (selectedGroups.size === 0) {
      selectedGroups = new Set(['needs', 'wants', 'savings'] as BudgetGroupKey[]);
      sliderValues = { needs: 50, wants: 30, savings: 20 };
    }
    renderModal();
    allocOverlay.classList.remove('hidden');
  };
  const closeAllocModal = () => allocOverlay.classList.add('hidden');

  const renderModal = () => {
    // Group chips
    const chipContainer = document.getElementById('alloc-group-selector')!;
    chipContainer.innerHTML = ALL_GROUPS.map(g => {
      const active = selectedGroups.has(g);
      const m = GROUP_META[g];
      return `<button type="button" class="chip alloc-chip ${active ? 'active' : ''}" data-group="${g}" aria-pressed="${active}">
        <span class="dot" style="background:${m.color};"></span>${m.label}
      </button>`;
    }).join('');

    chipContainer.querySelectorAll('.alloc-chip').forEach(el => {
      el.addEventListener('click', () => {
        const g = (el as HTMLElement).dataset.group as BudgetGroupKey;
        if (selectedGroups.has(g)) {
          if (selectedGroups.size <= 3) { showToast('Minimum 3 groups required', 'info'); return; }
          selectedGroups.delete(g);
          delete sliderValues[g];
        } else {
          if (selectedGroups.size >= 5) { showToast('Maximum 5 groups allowed', 'info'); return; }
          selectedGroups.add(g);
          sliderValues[g] = 0;
        }
        renderModal();
      });
    });

    // Sliders
    const sliderContainer = document.getElementById('alloc-sliders')!;
    sliderContainer.innerHTML = [...selectedGroups].map(g => {
      const val = sliderValues[g] ?? 0;
      return `
        <div class="form-group">
          <div class="card-head" style="margin: 0;">
            <label class="form-label" for="slider-${g}">${GROUP_META[g].label}</label>
            <span id="lbl-${g}" class="amount">${val}%</span>
          </div>
          <input type="range" id="slider-${g}" data-group="${g}" min="0" max="100" step="1" value="${val}" />
        </div>
      `;
    }).join('');

    sliderContainer.querySelectorAll('input[type="range"]').forEach(el => {
      el.addEventListener('input', () => {
        const g = (el as HTMLInputElement).dataset.group as BudgetGroupKey;
        sliderValues[g] = Number((el as HTMLInputElement).value);
        const lbl = document.getElementById(`lbl-${g}`);
        if (lbl) lbl.textContent = `${sliderValues[g]}%`;
        updateSumDisplay();
      });
    });

    updateSumDisplay();
  };

  const updateSumDisplay = () => {
    const sum = [...selectedGroups].reduce((acc, g) => acc + (sliderValues[g] ?? 0), 0);
    const el = document.getElementById('alloc-sum-display')!;
    el.textContent = `Total ${sum}%`;
    el.style.color = Math.abs(sum - 100) < 0.1 ? 'var(--color-positive)' : 'var(--color-negative)';
  };

  document.getElementById('btn-categories')?.addEventListener('click', () => {
    openCategoryManager(() => {
      suggestionEl().classList.add('hidden'); // its category names are now stale
      void loadBudgets();
    });
  });

  // Wire up modal buttons
  document.getElementById('btn-configure-allocation')?.addEventListener('click', openModal);
  document.getElementById('alloc-modal-close')?.addEventListener('click', closeAllocModal);
  allocOverlay.addEventListener('click', (e) => { if (e.target === allocOverlay) closeAllocModal(); });

  document.getElementById('alloc-auto-balance')?.addEventListener('click', () => {
    const groups = [...selectedGroups];
    const equal = Math.floor(100 / groups.length);
    const remainder = 100 - equal * groups.length;
    groups.forEach((g, i) => { sliderValues[g] = equal + (i === 0 ? remainder : 0); });
    renderModal();
  });

  document.getElementById('alloc-save')?.addEventListener('click', async () => {
    const allocations: BudgetAllocation[] = [...selectedGroups].map(g => ({ group_key: g, percentage: sliderValues[g] ?? 0 }));
    const sum = allocations.reduce((s, a) => s + a.percentage, 0);
    if (allocations.some(a => a.percentage <= 0)) { showToast('Give every selected group more than 0%', 'error'); return; }
    if (Math.abs(sum - 100) > 0.01) { showToast(`Percentages must total 100% (currently ${sum}%)`, 'error'); return; }
    try {
      const res = await api.updateBudgetAllocation(allocations);
      currentAllocations = res.allocations;
      renderAllocationBar(currentAllocations);
      closeAllocModal();
      showToast('Allocations saved', 'success');
      loadBudgets();
    } catch (err: any) {
      showToast(err.message || 'Failed to save allocations', 'error');
    }
  });

  // ── Suggest ──────────────────────────────────────────────────────────────
  const suggestionEl = () => document.getElementById('budget-suggestion')!;

  document.getElementById('btn-suggest-budget')?.addEventListener('click', async () => {
    const panel = suggestionEl();
    if (!panel.classList.contains('hidden')) {
      panel.classList.add('hidden');
      return;
    }
    try {
      const summary = await api.getDashboard();
      const income = summary.budget_income || summary.monthly_income;
      if (!income) {
        showToast('Record some income first, then ask for a suggestion', 'info');
        return;
      }
      const [{ suggestion, categories }, budgets] = await Promise.all([
        api.suggestBudgets(income),
        api.getBudgets(viewDate),
      ]);
      panel.innerHTML = `
        <p style="margin-bottom: var(--space-sm);">Based on <strong>${fmt(income)}</strong> of income and your allocations:</p>
        ${Object.entries(suggestion).map(([key, s]) => {
          const meta = GROUP_META[key as BudgetGroupKey];
          const names = categories.filter(c => c.budget_group === key).map(c => c.name);
          const planned = budgets.groups[key]?.budget ?? 0;
          return `
            <div style="margin-bottom:var(--space-md);">
              <div style="display:flex; justify-content:space-between; gap:var(--space-sm); font-weight:600;">
                <span>${meta?.label ?? escapeHtml(key)} (${s.percentage}%)</span>
                <span class="num">${fmt(s.amount)}</span>
              </div>
              <div class="form-hint">
                ${fmt(planned)} in limits so far${names.length ? ` · ${escapeHtml(names.join(', '))}` : ''}
              </div>
            </div>
          `;
        }).join('')}
        <p class="form-hint">A guide only. Use “Add limit” to set limits within each amount.</p>
      `;
      panel.classList.remove('hidden');
    } catch {
      showToast('Failed to generate suggestions', 'error');
    }
  });

  await Promise.all([loadAllocation(), loadBudgets(), setAside.load()]);
};
