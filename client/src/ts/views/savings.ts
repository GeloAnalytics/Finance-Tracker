import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { formatDate, parseDate } from '../utils/date.js';
import { icon } from '../icons.js';
import { fillWalletSelect, walletField, walletValue } from '../utils/wallet-select.js';
import { peso } from '../utils/format.js';
import type { SavingsGoal } from '../types.js';
import { monthsToReachGoal, projectedCompletionDate, requiredMonthlyContribution } from '../utils/savings-calc.js';

export const renderSavings = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Savings goals</h2>
        <p class="page-subtitle">Set a target, add to it, and see how far you are.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-new-goal">${icon('add')}New goal</button>
    </div>

    <p class="muted hidden" id="savings-pace"></p>
    <div class="goal-grid" id="savings-list">
      <div class="empty-state">Loading goals…</div>
    </div>
  `;

  // Append "Add / Edit Goal" modal to body
  document.getElementById('savings-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="savings-modal">
      <div class="modal-content" role="dialog" aria-labelledby="savings-modal-title">
        <div class="modal-header">
          <h3 class="modal-title" id="savings-modal-title">New savings goal</h3>
          <button type="button" class="icon-btn" id="btn-close-savings-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="savings-form" class="modal-body">
          <div class="form-group">
            <label class="form-label" for="goal-name">Goal name</label>
            <input type="text" id="goal-name" class="form-input" placeholder="e.g. Emergency fund, vacation" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="goal-target">Target amount (₱)</label>
            <input type="number" inputmode="decimal" id="goal-target" class="form-input" step="0.01" min="0.01" placeholder="0.00" required>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="goal-current">Saved so far (₱)</label>
              <input type="number" inputmode="decimal" id="goal-current" class="form-input" step="0.01" min="0" placeholder="0.00" value="0">
            </div>
            <div class="form-group">
              <label class="form-label" for="goal-deadline">Deadline (optional)</label>
              <input type="date" id="goal-deadline" class="form-input">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="goal-spend-from">Spend it from (optional)</label>
            <input type="date" id="goal-spend-from" class="form-input">
            <span class="form-hint">Only for spending money you are keeping for later. The Overview counts it as yours to spend from that day.</span>
          </div>
          <div class="form-group">
            <label class="form-label" for="goal-icon">Icon (emoji)</label>
            <input type="text" id="goal-icon" class="form-input" placeholder="🎯" maxlength="4" value="🎯">
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="btn-cancel-savings-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-save-goal">Save goal</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Append "Contribute" modal to body
  document.getElementById('savings-contribute-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="savings-contribute-modal">
      <div class="modal-content" role="dialog" aria-labelledby="contribute-modal-title">
        <div class="modal-header">
          <h3 class="modal-title" id="contribute-modal-title">Add contribution</h3>
          <button type="button" class="icon-btn" id="btn-close-contribute-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="contribute-form" class="modal-body">
          <div class="form-group">
            <label class="form-label" for="contribute-amount">Amount (₱)</label>
            <input type="number" inputmode="decimal" id="contribute-amount" class="form-input" step="0.01" min="0.01" placeholder="0.00" required>
          </div>
          <div>
            <label class="check-line">
              <input type="checkbox" id="contribute-record" checked>
              <span id="contribute-record-label">Record it in Transactions as money saved</span>
            </label>
            <span class="form-hint" id="contribute-record-hint">Untick for money you had already saved.</span>
          </div>
          ${walletField('contribute-wallet', 'Wallet')}
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="btn-cancel-contribute-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-save-contribute">Add contribution</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // Append "Goal Calculator" modal to body
  document.getElementById('goal-calc-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="goal-calc-modal">
      <div class="modal-content" role="dialog" aria-labelledby="goal-calc-title">
        <div class="modal-header">
          <h3 class="modal-title" id="goal-calc-title">Goal calculator</h3>
          <button type="button" class="icon-btn" id="btn-close-goal-calc" aria-label="Close">${icon('close')}</button>
        </div>
        <div class="modal-body">
          <div class="segmented">
            <button type="button" class="goal-calc-mode-btn active" data-mode="contribution">By monthly amount</button>
            <button type="button" class="goal-calc-mode-btn" data-mode="deadline">By target date</button>
          </div>
          <div class="form-group" id="goal-calc-input-contribution">
            <label class="form-label" for="goal-calc-monthly">Monthly contribution (₱)</label>
            <input type="number" inputmode="decimal" id="goal-calc-monthly" class="form-input" step="0.01" min="0.01" placeholder="e.g. 2000">
          </div>
          <div class="form-group hidden" id="goal-calc-input-deadline">
            <label class="form-label" for="goal-calc-date">Target date</label>
            <input type="date" id="goal-calc-date" class="form-input">
          </div>
          <button type="button" class="btn btn-primary" id="btn-goal-calc-run">Calculate</button>
          <div id="goal-calc-result" class="demo-banner hidden" style="margin: 0;"></div>
        </div>
      </div>
    </div>
  `);

  let goalsCache: SavingsGoal[] = [];
  let editingGoalId: number | null = null;
  let contributingGoalId: number | null = null;
  let withdrawing = false;

  // ── Contribute Modal Logic ──────────────────────────────────────────────────
  const contributeModal = document.getElementById('savings-contribute-modal');

  const contributeWallet = () => document.getElementById('contribute-wallet') as HTMLSelectElement;

  const openContributeModal = (goalId: number, goalName: string, withdraw = false, held = 0) => {
    contributingGoalId = goalId;
    withdrawing = withdraw;
    const title = document.getElementById('contribute-modal-title');
    const amountInput = document.getElementById('contribute-amount') as HTMLInputElement;
    if (title) title.textContent = withdraw ? `Take out of: ${goalName}` : `Contribute to: ${goalName}`;
    if (amountInput) {
      amountInput.value = '';
      amountInput.max = withdraw ? String(held) : '';
    }
    document.getElementById('contribute-record-label')!.textContent = withdraw
      ? 'Record it in Transactions as money coming back'
      : 'Record it in Transactions as money saved';
    document.getElementById('contribute-record-hint')!.textContent = withdraw
      ? 'Untick to only correct the amount in the goal.'
      : 'Untick for money you had already saved.';
    document.getElementById('btn-save-contribute')!.textContent = withdraw ? 'Withdraw' : 'Add contribution';
    void fillWalletSelect(contributeWallet());
    contributeModal?.classList.remove('hidden');
    amountInput?.focus();
  };

  const closeContributeModal = () => {
    contributeModal?.classList.add('hidden');
    contributingGoalId = null;
    (document.getElementById('contribute-form') as HTMLFormElement)?.reset();
  };

  document.getElementById('btn-close-contribute-modal')?.addEventListener('click', closeContributeModal);
  document.getElementById('btn-cancel-contribute-modal')?.addEventListener('click', closeContributeModal);
  contributeModal?.addEventListener('click', (e) => { if (e.target === contributeModal) closeContributeModal(); });

  document.getElementById('contribute-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (contributingGoalId === null) return;
    const amountInput = document.getElementById('contribute-amount') as HTMLInputElement;
    const num = parseFloat(amountInput.value);
    if (isNaN(num) || num <= 0) { showToast('Enter a valid amount greater than ₱0', 'error'); return; }
    const submitBtn = document.getElementById('btn-save-contribute') as HTMLButtonElement;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';
    try {
      const record = (document.getElementById('contribute-record') as HTMLInputElement).checked;
      const details = { wallet_id: walletValue(contributeWallet()) };
      if (withdrawing) {
        await api.withdrawSavings(contributingGoalId, num, record, details);
        showToast('Taken out of the goal', 'success');
      } else {
        await api.contributeSavings(contributingGoalId, num, record, details);
        showToast('Contribution added! 🎉', 'success');
      }
      closeContributeModal();
      loadSavings();
    } catch (err: any) {
      showToast(err.message || 'Failed to save', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = withdrawing ? 'Withdraw' : 'Add contribution';
    }
  });

  /** What a goal needs each month to make its date; null without one, or once it has passed. */
  const monthlyNeeded = (g: SavingsGoal) => {
    if (!g.deadline || g.is_completed) return null;
    const needed = requiredMonthlyContribution(g.current_amount || 0, g.target_amount, parseDate(g.deadline));
    // Due within a month: all that is left.
    return needed === null ? null : Math.min(needed, g.target_amount - (g.current_amount || 0));
  };
  const paceLine = (g: SavingsGoal) => {
    if (g.is_completed || !g.deadline) return '';
    const needed = monthlyNeeded(g);
    if (needed === null) return '<div class="row-meta"><span class="badge badge-warning">Date passed</span></div>';
    return needed > 0 ? `<div class="row-meta">${peso(needed)} a month to make it</div>` : '';
  };

  // ── Load Savings Goals ───────────────────────────────────────────────────────
  const loadSavings = async () => {
    try {
      const response = await api.getSavings();
      goalsCache = response.data ?? [];
      const list = document.getElementById('savings-list');
      if (!list) return;

      // What the dated goals ask for each month.
      const pace = document.getElementById('savings-pace')!;
      const needed = goalsCache.reduce((sum, g) => sum + (monthlyNeeded(g) ?? 0), 0);
      pace.classList.toggle('hidden', !needed);
      if (needed) pace.innerHTML = `Your goals with a date need <strong>${peso(needed)}</strong> a month.`;

      if (goalsCache.length === 0) {
        list.innerHTML = '<div class="card empty-state"><strong>No savings goals yet.</strong><span>Start with an emergency fund, a trip, or something you want to buy.</span></div>';
        return;
      }

      list.innerHTML = goalsCache.map((g: SavingsGoal) => {
        const current = g.current_amount || 0;
        const target  = g.target_amount  || 1;
        const percent = Math.min(100, (current / target) * 100);
        return `
          <article class="card goal">
            <div class="card-head" style="margin: 0;">
              <span class="tile">${escapeHtml(g.icon || '🎯')}</span>
              ${g.is_completed ? '<span class="badge badge-positive">Completed</span>' : `<span class="badge">${percent.toFixed(0)}%</span>`}
            </div>
            <div>
              <h3>${escapeHtml(g.name)}</h3>
              <div class="row-meta">${g.deadline ? `Target date ${formatDate(g.deadline)}` : 'No target date'}</div>
              ${g.spend_from ? `<div class="row-meta"><span class="badge">Spending money from ${formatDate(g.spend_from)}</span></div>` : ''}
              ${paceLine(g)}
            </div>
            <div class="goal-figures">
              <div><div class="row-meta">Saved</div><div class="stat-value positive">${peso(current)}</div></div>
              <div><div class="row-meta">of</div><div class="amount muted">${peso(g.target_amount)}</div></div>
            </div>
            <div class="progress"><span class="good" style="width: ${percent}%;"></span></div>
            <div class="card-head" style="margin: 0;">
              <div class="actions">
                <button type="button" class="btn btn-primary btn-sm btn-contribute" data-id="${g.id}">Contribute</button>
                ${current > 0 ? `<button type="button" class="btn btn-secondary btn-sm btn-withdraw" data-id="${g.id}">Withdraw</button>` : ''}
                <button type="button" class="btn btn-secondary btn-sm btn-goal-calc" data-id="${g.id}" data-name="${escapeHtml(g.name)}" data-current="${current}" data-target="${target}">Plan</button>
              </div>
              <div class="row-end">
                <button type="button" class="icon-btn btn-edit-goal" data-id="${g.id}" aria-label="Edit goal" title="Edit">${icon('edit')}</button>
                <button type="button" class="icon-btn danger btn-delete-goal" data-id="${g.id}" aria-label="Delete goal" title="Delete">${icon('trash')}</button>
              </div>
            </div>
          </article>
        `;
      }).join('');

      // Attach edit listeners
      document.querySelectorAll('.btn-edit-goal').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = Number((e.currentTarget as HTMLButtonElement).dataset.id);
          const goal = goalsCache.find(g => g.id === id);
          if (goal) openModal(goal);
        });
      });

      // Attach contribute listeners
      document.querySelectorAll('.btn-contribute').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = Number((e.currentTarget as HTMLButtonElement).dataset.id);
          const goal = goalsCache.find(g => g.id === id);
          if (goal) openContributeModal(goal.id, goal.name);
        });
      });

      document.querySelectorAll<HTMLButtonElement>('.btn-withdraw').forEach(btn => {
        btn.addEventListener('click', () => {
          const goal = goalsCache.find(g => g.id === Number(btn.dataset.id));
          if (goal) openContributeModal(goal.id, goal.name, true, goal.current_amount);
        });
      });

      // Attach goal-calculator listeners
      document.querySelectorAll<HTMLButtonElement>('.btn-goal-calc').forEach(btn => {
        btn.addEventListener('click', () => {
          openCalcModal(
            btn.dataset.name || 'Goal',
            parseFloat(btn.dataset.current || '0'),
            parseFloat(btn.dataset.target || '0')
          );
        });
      });

      // Attach delete listeners
      document.querySelectorAll('.btn-delete-goal').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const id = (e.currentTarget as HTMLButtonElement).dataset.id;
          if (id && confirm('Delete this savings goal?')) {
            try {
              await api.deleteSavingsGoal(Number(id));
              showToast('Goal deleted', 'success');
              loadSavings();
            } catch {
              showToast('Failed to delete goal', 'error');
            }
          }
        });
      });

    } catch (err) {
      console.error(err);
      showToast('Failed to load savings goals', 'error');
    }
  };

  // ── Modal Logic ──────────────────────────────────────────────────────────────
  const modal = document.getElementById('savings-modal');
  const modalTitle = document.getElementById('savings-modal-title');
  const saveBtn = document.getElementById('btn-save-goal');

  const openModal = (goal?: SavingsGoal) => {
    editingGoalId = goal?.id ?? null;
    if (modalTitle) modalTitle.textContent = goal ? 'Edit savings goal' : 'New savings goal';
    if (saveBtn) saveBtn.textContent = goal ? 'Update goal' : 'Create goal';

    const nameInput = document.getElementById('goal-name') as HTMLInputElement;
    const targetInput = document.getElementById('goal-target') as HTMLInputElement;
    const currentInput = document.getElementById('goal-current') as HTMLInputElement;
    const deadlineInput = document.getElementById('goal-deadline') as HTMLInputElement;
    const iconInput = document.getElementById('goal-icon') as HTMLInputElement;
    const spendInput = document.getElementById('goal-spend-from') as HTMLInputElement;

    if (goal) {
      nameInput.value = goal.name;
      targetInput.value = String(goal.target_amount);
      currentInput.value = String(goal.current_amount);
      deadlineInput.value = goal.deadline ? goal.deadline.substring(0, 10) : '';
      spendInput.value = goal.spend_from ? goal.spend_from.substring(0, 10) : '';
      iconInput.value = goal.icon || '🎯';
    } else {
      (document.getElementById('savings-form') as HTMLFormElement)?.reset();
      iconInput.value = '🎯';
    }

    modal?.classList.remove('hidden');
    nameInput.focus();
  };

  const closeModal = () => {
    modal?.classList.add('hidden');
    (document.getElementById('savings-form') as HTMLFormElement)?.reset();
    editingGoalId = null;
  };

  document.getElementById('btn-new-goal')?.addEventListener('click', () => openModal());
  document.getElementById('btn-close-savings-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-savings-modal')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  // ── Form Submit ──────────────────────────────────────────────────────────────
  document.getElementById('savings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const nameVal = (document.getElementById('goal-name') as HTMLInputElement).value.trim();
    const targetVal = parseFloat((document.getElementById('goal-target') as HTMLInputElement).value);
    const currentVal = parseFloat((document.getElementById('goal-current') as HTMLInputElement).value) || 0;
    const deadlineVal = (document.getElementById('goal-deadline') as HTMLInputElement).value || null;
    const spendVal = (document.getElementById('goal-spend-from') as HTMLInputElement).value || null;
    const iconVal = (document.getElementById('goal-icon') as HTMLInputElement).value.trim() || '🎯';

    if (!nameVal) { showToast('Please enter a goal name', 'error'); return; }
    if (isNaN(targetVal) || targetVal <= 0) { showToast('Target amount must be greater than ₱0', 'error'); return; }
    if (currentVal < 0) { showToast('Starting amount cannot be negative', 'error'); return; }

    const submitBtn = document.getElementById('btn-save-goal') as HTMLButtonElement;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      if (editingGoalId !== null) {
        await api.updateSavingsGoal(editingGoalId, {
          name: nameVal,
          target_amount: targetVal,
          current_amount: currentVal,
          deadline: deadlineVal,
          spend_from: spendVal,
          icon: iconVal,
        });
        showToast('Savings goal updated!', 'success');
      } else {
        await api.createSavingsGoal({
          name: nameVal,
          target_amount: targetVal,
          current_amount: currentVal,
          deadline: deadlineVal,
          spend_from: spendVal,
          icon: iconVal,
        });
        showToast('Savings goal created!', 'success');
      }
      closeModal();
      loadSavings();
    } catch (err: any) {
      showToast(err.message || 'Failed to save goal', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = editingGoalId ? 'Update goal' : 'Create goal';
    }
  });

  // ── Goal Calculator Modal Logic ──────────────────────────────────────────────
  const calcModal = document.getElementById('goal-calc-modal');
  const calcTitle = document.getElementById('goal-calc-title') as HTMLElement;
  const calcResult = document.getElementById('goal-calc-result') as HTMLElement;
  const calcMonthlyInput = document.getElementById('goal-calc-monthly') as HTMLInputElement;
  const calcDateInput = document.getElementById('goal-calc-date') as HTMLInputElement;
  const calcInputContribution = document.getElementById('goal-calc-input-contribution') as HTMLElement;
  const calcInputDeadline = document.getElementById('goal-calc-input-deadline') as HTMLElement;

  let calcMode: 'contribution' | 'deadline' = 'contribution';
  let calcGoal: { current: number; target: number } | null = null;

  function openCalcModal(name: string, current: number, target: number) {
    calcGoal = { current, target };
    calcTitle.textContent = `Calculate: ${name}`;
    calcMonthlyInput.value = '';
    calcDateInput.value = '';
    calcResult.classList.add('hidden');
    calcModal?.classList.remove('hidden');
  }
  const closeCalcModal = () => calcModal?.classList.add('hidden');

  document.getElementById('btn-close-goal-calc')?.addEventListener('click', closeCalcModal);
  calcModal?.addEventListener('click', (e) => { if (e.target === calcModal) closeCalcModal(); });

  calcModal?.querySelectorAll<HTMLButtonElement>('.goal-calc-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      calcMode = btn.dataset.mode as 'contribution' | 'deadline';
      calcModal?.querySelectorAll('.goal-calc-mode-btn').forEach(b => b.classList.toggle('active', b === btn));
      calcInputContribution.classList.toggle('hidden', calcMode !== 'contribution');
      calcInputDeadline.classList.toggle('hidden', calcMode !== 'deadline');
      calcResult.classList.add('hidden');
    });
  });

  document.getElementById('btn-goal-calc-run')?.addEventListener('click', () => {
    if (!calcGoal) return;
    const { current, target } = calcGoal;

    if (calcMode === 'contribution') {
      const monthly = parseFloat(calcMonthlyInput.value);
      if (isNaN(monthly) || monthly <= 0) { showToast('Enter a valid monthly amount', 'error'); return; }
      const months = monthsToReachGoal(current, target, monthly);
      if (months === 0) {
        calcResult.innerHTML = `<strong>Goal already reached! 🎉</strong>`;
      } else {
        const date = projectedCompletionDate(current, target, monthly);
        const dateLabel = date ? date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '';
        calcResult.innerHTML = `Saving <strong>₱${monthly.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>/month, you'll reach this goal in <strong>${months} month${months === 1 ? '' : 's'}</strong> — around <strong>${dateLabel}</strong>.`;
      }
    } else {
      const dateVal = calcDateInput.value;
      if (!dateVal) { showToast('Select a target date', 'error'); return; }
      const deadline = parseDate(dateVal);
      const monthly = requiredMonthlyContribution(current, target, deadline);
      if (monthly === 0) {
        calcResult.innerHTML = `<strong>Goal already reached! 🎉</strong>`;
      } else if (monthly === null) {
        calcResult.innerHTML = `<strong class="negative">That date has already passed — pick a future date.</strong>`;
      } else {
        calcResult.innerHTML = `To reach this goal by <strong>${deadline.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>, save about <strong>₱${monthly.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>/month.`;
      }
    }
    calcResult.classList.remove('hidden');
  });

  loadSavings();
};
