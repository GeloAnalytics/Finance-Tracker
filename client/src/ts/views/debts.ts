import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import type { Debt } from '../types.js';
import { icon } from '../icons.js';
import { peso } from '../utils/format.js';
import { dueState, formatDate, todayString } from '../utils/date.js';
import { debtDueDate } from '../utils/budget-math.js';
import { fillWalletSelect, walletField, walletValue } from '../utils/wallet-select.js';
import { lendingCard, mountLending } from '../modules/lending/section.js';

export const renderDebts = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Debts</h2>
        <p class="page-subtitle">What you owe, a plan to clear it, and what others owe you.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-new-debt">${icon('add')}Add debt</button>
    </div>

    <div class="split">
      <section class="balance-card" style="grid-template-columns: minmax(0, 1fr);">
        <div>
          <div class="label">Total debt</div>
          <div class="balance-figure" id="debt-total">…</div>
          <div class="label" id="debt-cost"></div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Payoff plan</h3></div>
        <div class="toolbar">
          <select class="form-select" id="payoff-method" aria-label="Payoff method" style="flex: 1 1 200px;">
            <option value="snowball">Snowball: smallest balance first</option>
            <option value="avalanche">Avalanche: highest interest first</option>
          </select>
          <button type="button" class="btn btn-secondary" id="btn-calc-payoff">Calculate plan</button>
        </div>
        <div class="form-group">
          <label class="form-label" for="payoff-extra">Extra you can pay each month (₱, optional)</label>
          <input type="number" inputmode="decimal" id="payoff-extra" class="form-input" step="0.01" min="0" placeholder="0.00">
        </div>
        <div id="payoff-result" class="muted">Pick a method to see how long it takes.</div>
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h3>Your debts</h3></div>
      <div id="debt-list" class="rows"><div class="empty-state">Loading debts…</div></div>
    </section>

    ${lendingCard()}
  `;
  mountLending();

  // Append Modal HTML to body
  document.getElementById('debt-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="debt-modal">
      <div class="modal-content" role="dialog" aria-labelledby="debt-modal-title">
        <div class="modal-header">
          <h3 class="modal-title" id="debt-modal-title">Add debt</h3>
          <button type="button" class="icon-btn" id="btn-close-debt-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="debt-form" class="modal-body">
          <div class="form-group">
            <label class="form-label" for="debt-name">Debt name</label>
            <input type="text" id="debt-name" class="form-input" placeholder="e.g. Car loan, credit card" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="debt-balance">Current balance (₱)</label>
            <input type="number" inputmode="decimal" id="debt-balance" class="form-input" step="0.01" min="0" placeholder="0.00" required>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="debt-interest">Interest per year (%)</label>
              <input type="number" inputmode="decimal" id="debt-interest" class="form-input" step="0.01" min="0" placeholder="0.00" required>
            </div>
            <div class="form-group">
              <label class="form-label" for="debt-minimum">Minimum payment (₱)</label>
              <input type="number" inputmode="decimal" id="debt-minimum" class="form-input" step="0.01" min="0" placeholder="0.00" required>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="debt-due">Due day of the month (optional)</label>
            <input type="number" inputmode="numeric" id="debt-due" class="form-input" step="1" min="1" max="31" placeholder="e.g. 15">
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="btn-cancel-debt-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-save-debt">Save debt</button>
          </div>
        </form>
      </div>
    </div>
  `);

  document.getElementById('debt-pay-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal-overlay hidden" id="debt-pay-modal">
      <div class="modal-content" role="dialog" aria-labelledby="debt-pay-title">
        <div class="modal-header">
          <h3 class="modal-title" id="debt-pay-title">Record payment</h3>
          <button type="button" class="icon-btn" id="btn-close-pay-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="debt-pay-form" class="modal-body">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="debt-pay-amount">Amount (₱)</label>
              <input type="number" inputmode="decimal" id="debt-pay-amount" class="form-input" step="0.01" min="0.01" required>
            </div>
            <div class="form-group">
              <label class="form-label" for="debt-pay-date">Date</label>
              <input type="date" id="debt-pay-date" class="form-input" required>
            </div>
          </div>
          ${walletField('debt-pay-wallet', 'Paid from')}
          <span class="form-hint">This lowers the balance and adds an expense to your transactions.</span>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="btn-cancel-pay-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-save-payment">Record payment</button>
          </div>
        </form>
      </div>
    </div>
  `);
  const payModal = document.getElementById('debt-pay-modal')!;
  const payAmount = document.getElementById('debt-pay-amount') as HTMLInputElement;
  const payDate = document.getElementById('debt-pay-date') as HTMLInputElement;
  const paySave = document.getElementById('btn-save-payment') as HTMLButtonElement;
  const payWallet = document.getElementById('debt-pay-wallet') as HTMLSelectElement;
  // Debts with a payment recorded this month.
  let paidThisMonth = new Set<number>();
  let payingDebtId: number | null = null;

  let debtsCache: Debt[] = [];
  let editingDebtId: number | null = null;

  const openPayModal = (debt: Debt) => {
    payingDebtId = debt.id;
    document.getElementById('debt-pay-title')!.textContent = `Pay: ${debt.name}`;
    const minimum = debt.minimum_payment > 0 ? Math.min(debt.minimum_payment, debt.current_balance) : null;
    payAmount.value = minimum === null ? '' : String(minimum);
    payAmount.max = String(debt.current_balance);
    payDate.value = todayString();
    void fillWalletSelect(payWallet);
    payModal.classList.remove('hidden');
    payAmount.focus();
  };
  const closePayModal = () => payModal.classList.add('hidden');
  document.getElementById('btn-close-pay-modal')?.addEventListener('click', closePayModal);
  document.getElementById('btn-cancel-pay-modal')?.addEventListener('click', closePayModal);
  payModal.addEventListener('click', (e) => { if (e.target === payModal) closePayModal(); });

  document.getElementById('debt-pay-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number(payAmount.value);
    if (payingDebtId === null || !(amount > 0)) { showToast('Enter an amount above ₱0', 'error'); return; }
    paySave.disabled = true;
    try {
      await api.payDebt(payingDebtId, amount, { date: payDate.value || undefined, wallet_id: walletValue(payWallet) });
      closePayModal();
      showToast('Payment recorded and added to your transactions', 'success');
      loadDebts();
    } catch (err: any) {
      showToast(err.message || 'Failed to record the payment', 'error');
    } finally {
      paySave.disabled = false;
    }
  });

  const monthlyInterest = (d: Debt) => ((d.current_balance || 0) * (d.interest_rate || 0)) / 1200;

  // ── Load Debts ───────────────────────────────────────────────────────────────
  const loadDebts = async () => {
    try {
      const [response, summary] = await Promise.all([api.getDebts(), api.getDashboard().catch(() => null)]);
      debtsCache = response.data ?? [];
      paidThisMonth = new Set((summary?.due_debts ?? []).filter((d) => d.paid_this_month).map((d) => d.id));
      const list = document.getElementById('debt-list');
      const totalEl = document.getElementById('debt-total');
      if (!list || !totalEl) return;

      // What owing it costs, before anything is paid off.
      const interest = debtsCache.reduce((sum, d) => sum + monthlyInterest(d), 0);
      const minimums = debtsCache.reduce((sum, d) => sum + Math.min(d.minimum_payment || 0, d.current_balance || 0), 0);
      document.getElementById('debt-cost')!.textContent = minimums || interest
        ? `${peso(minimums)} a month in minimum payments, ${peso(interest)} of it interest` : '';
      void showPayoff();

      if (debtsCache.length === 0) {
        list.innerHTML = '<div class="empty-state">No debts recorded.</div>';
        totalEl.textContent = '₱0.00';
        return;
      }

      const total = response.total_debt ?? debtsCache.reduce((sum: number, d: Debt) => sum + (d.current_balance || 0), 0);
      totalEl.textContent = '₱' + Number(total).toLocaleString('en-US', { minimumFractionDigits: 2 });

      list.innerHTML = debtsCache.map((d: Debt) => {
        const balance  = d.current_balance || 0;
        const interest = d.interest_rate   || 0;
        const minimum  = d.minimum_payment || 0;
        const due = d.due_date && balance > 0
          ? debtDueDate(d.due_date, paidThisMonth.has(d.id), todayString())
          : null;
        const state = dueState(due);
        const paid = d.total_amount > 0 ? Math.max(0, Math.min(100, (1 - balance / d.total_amount) * 100)) : 0;
        return `
          <div class="meter">
            <div class="meter-head">
              <div>
                <div class="row-title">${escapeHtml(d.name)} ${balance === 0 ? '<span class="badge badge-positive">Paid off</span>' : ''}</div>
                <div class="row-meta">
                  <span>${interest.toFixed(2)}% a year${monthlyInterest(d) >= 1 ? `, about ${peso(monthlyInterest(d))} a month` : ''}</span>
                  <span>Minimum ${peso(minimum)}</span>
                  <span>${paid.toFixed(0)}% of ${peso(d.total_amount)} paid</span>
                  ${due ? `<span>${paidThisMonth.has(d.id) ? 'Next due' : 'Due'} ${formatDate(due, { month: 'short', day: 'numeric' })}</span>` : ''}
                  ${state === 'overdue' ? '<span class="badge badge-warning">No payment recorded</span>' : state === 'soon' ? '<span class="badge badge-warning">Due soon</span>' : ''}
                </div>
              </div>
              <div class="row-end">
                <span class="stat-value">${peso(balance)}</span>
                ${balance > 0 ? `<button type="button" class="btn btn-primary btn-sm btn-pay-debt" data-id="${d.id}">Pay</button>` : ''}
                <button type="button" class="icon-btn btn-edit-debt" data-id="${d.id}" aria-label="Edit debt" title="Edit">${icon('edit')}</button>
                <button type="button" class="icon-btn danger btn-delete-debt" data-id="${d.id}" aria-label="Delete debt" title="Delete">${icon('trash')}</button>
              </div>
            </div>
            <div class="progress"><span class="good" style="width: ${paid}%;"></span></div>
          </div>
        `;
      }).join('');

      list.querySelectorAll<HTMLButtonElement>('.btn-pay-debt').forEach(btn => {
        btn.addEventListener('click', () => {
          const debt = debtsCache.find(d => d.id === Number(btn.dataset.id));
          if (debt) openPayModal(debt);
        });
      });

      // Attach edit listeners
      document.querySelectorAll('.btn-edit-debt').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = Number((e.currentTarget as HTMLButtonElement).dataset.id);
          const debt = debtsCache.find(d => d.id === id);
          if (debt) openModal(debt);
        });
      });

      // Attach delete listeners
      document.querySelectorAll('.btn-delete-debt').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const id = (e.currentTarget as HTMLButtonElement).dataset.id;
          if (id && confirm('Delete this debt? This cannot be undone.')) {
            try {
              await api.deleteDebt(Number(id));
              showToast('Debt deleted', 'success');
              loadDebts();
            } catch {
              showToast('Failed to delete debt', 'error');
            }
          }
        });
      });

    } catch (err) {
      console.error(err);
      showToast('Failed to load debts', 'error');
    }
  };

  // ── Calculate Payoff Plan ────────────────────────────────────────────────────
  const showPayoff = async () => {
    const method = (document.getElementById('payoff-method') as HTMLSelectElement).value;
    const res = document.getElementById('payoff-result');
    const calcBtn = document.getElementById('btn-calc-payoff') as HTMLButtonElement;
    if (!res) return;

    calcBtn.disabled = true;
    calcBtn.textContent = 'Calculating...';
    res.innerHTML = '<span class="muted">Calculating…</span>';

    try {
      const extra = Math.max(Number((document.getElementById('payoff-extra') as HTMLInputElement).value) || 0, 0);
      const [plan, minimumOnly] = await Promise.all([
        api.getPayoffPlan(method, extra),
        extra ? api.getPayoffPlan(method, 0) : null,
      ]);
      if (plan.order.length === 0) {
        res.innerHTML = '<span class="muted">No active debts to calculate. Add a debt first.</span>';
      } else if (!plan.payable) {
        res.innerHTML = '<span class="negative">At these minimum payments your debts will not be cleared within 30 years. Raise a minimum payment and calculate again.</span>';
      } else {
        const now = new Date();
        const done = new Date(now.getFullYear(), now.getMonth() + plan.total_months, 1)
          .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const saved = !minimumOnly ? ''
          : minimumOnly.payable
            ? ` That is ${minimumOnly.total_months - plan.total_months} months sooner and ${peso(minimumOnly.total_interest - plan.total_interest)} less interest than minimums alone.`
            : ' Minimum payments alone would not clear them.';
        res.innerHTML = `${extra ? `Paying ${peso(extra)} extra a month` : 'At the minimum payments'}, you can be debt-free by <strong>${done}</strong> (${plan.total_months} months). Interest on the way: <strong>${peso(plan.total_interest)}</strong>.${saved}`;
      }
    } catch {
      res.innerHTML = '<span class="negative">Could not calculate a plan. Please try again.</span>';
    } finally {
      calcBtn.disabled = false;
      calcBtn.textContent = 'Calculate plan';
    }
  };
  document.getElementById('btn-calc-payoff')?.addEventListener('click', () => void showPayoff());
  document.getElementById('payoff-method')?.addEventListener('change', () => void showPayoff());

  // ── Modal Logic ──────────────────────────────────────────────────────────────
  const modal = document.getElementById('debt-modal');
  const modalTitle = document.getElementById('debt-modal-title');
  const saveBtn = document.getElementById('btn-save-debt');

  const openModal = (debt?: Debt) => {
    editingDebtId = debt?.id ?? null;
    if (modalTitle) modalTitle.textContent = debt ? 'Edit debt' : 'Add debt';
    if (saveBtn) saveBtn.textContent = debt ? 'Update debt' : 'Save debt';

    const nameInput = document.getElementById('debt-name') as HTMLInputElement;
    const balanceInput = document.getElementById('debt-balance') as HTMLInputElement;
    const interestInput = document.getElementById('debt-interest') as HTMLInputElement;
    const minimumInput = document.getElementById('debt-minimum') as HTMLInputElement;
    const dueInput = document.getElementById('debt-due') as HTMLInputElement;

    if (debt) {
      dueInput.value = debt.due_date ? String(debt.due_date) : '';
      nameInput.value = debt.name;
      balanceInput.value = String(debt.current_balance);
      interestInput.value = String(debt.interest_rate);
      minimumInput.value = String(debt.minimum_payment);
    } else {
      (document.getElementById('debt-form') as HTMLFormElement).reset();
    }

    modal?.classList.remove('hidden');
    nameInput.focus();
  };

  const closeModal = () => {
    modal?.classList.add('hidden');
    (document.getElementById('debt-form') as HTMLFormElement)?.reset();
    editingDebtId = null;
  };

  document.getElementById('btn-new-debt')?.addEventListener('click', () => openModal());
  document.getElementById('btn-close-debt-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-debt-modal')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  // ── Form Submit ──────────────────────────────────────────────────────────────
  document.getElementById('debt-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const nameVal = (document.getElementById('debt-name') as HTMLInputElement).value.trim();
    const balanceVal = parseFloat((document.getElementById('debt-balance') as HTMLInputElement).value);
    const interestVal = parseFloat((document.getElementById('debt-interest') as HTMLInputElement).value);
    const minimumVal = parseFloat((document.getElementById('debt-minimum') as HTMLInputElement).value);

    const dueText = (document.getElementById('debt-due') as HTMLInputElement).value;
    const dueVal = dueText ? Number(dueText) : null;

    if (!nameVal) { showToast('Please enter a debt name', 'error'); return; }
    if (dueVal !== null && !(Number.isInteger(dueVal) && dueVal >= 1 && dueVal <= 31)) {
      showToast('Due day must be from 1 to 31', 'error');
      return;
    }
    // A new debt needs a balance; an existing one can be paid down to zero.
    if (isNaN(balanceVal) || balanceVal < 0 || (editingDebtId === null && balanceVal === 0)) {
      showToast('Balance must be greater than ₱0', 'error');
      return;
    }
    if (isNaN(interestVal) || interestVal < 0) { showToast('Interest rate must be 0% or more', 'error'); return; }
    if (isNaN(minimumVal) || minimumVal < 0) { showToast('Minimum payment must be ₱0 or more', 'error'); return; }

    const submitBtn = document.getElementById('btn-save-debt') as HTMLButtonElement;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      if (editingDebtId !== null) {
        const existing = debtsCache.find(d => d.id === editingDebtId);
        await api.updateDebt(editingDebtId, {
          name: nameVal,
          current_balance: balanceVal,
          // Keep the original amount unless the debt has grown past it.
          ...(existing && balanceVal > existing.total_amount ? { total_amount: balanceVal } : {}),
          interest_rate: interestVal,
          minimum_payment: minimumVal,
          is_active: balanceVal > 0,
          due_date: dueVal,
        });
        showToast('Debt updated successfully!', 'success');
      } else {
        await api.createDebt({
          name: nameVal,
          current_balance: balanceVal,
          total_amount: balanceVal,
          interest_rate: interestVal,
          minimum_payment: minimumVal,
          due_date: dueVal,
        });
        showToast('Debt added successfully!', 'success');
      }
      closeModal();
      loadDebts();
    } catch (err: any) {
      showToast(err.message || 'Failed to save debt', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = editingDebtId ? 'Update debt' : 'Save debt';
    }
  });

  loadDebts();
};
