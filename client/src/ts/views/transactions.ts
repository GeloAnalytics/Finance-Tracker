import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { dateRange, parseDate, todayString } from '../utils/date.js';
import { transactionsToCsv } from '../utils/csv.js';
import { saveTextFile } from '../platform.js';
import { icon } from '../icons.js';
import { categoryShortcut, openCategoryManager, wireCategoryShortcut } from '../utils/category-manager.js';
import { fillWalletSelect, walletField, walletValue } from '../utils/wallet-select.js';
import { entryAmount, entryCategory } from '../utils/entry.js';
import { peso } from '../utils/format.js';
import type { Transaction, Category, EntryType } from '../types.js';
import type { Loan } from '../modules/lending/types.js';

const ENTRY_TYPES: EntryType[] = ['income', 'expense', 'borrowed', 'lent', 'repaid'];

export const renderTransactions = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Transactions</h2>
        <p class="page-subtitle">Everything coming in and going out.</p>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-secondary" id="btn-categories">${icon('tags')}Categories</button>
        <button type="button" class="btn btn-secondary" id="btn-export-csv">${icon('download')}Export CSV</button>
        <button type="button" class="btn btn-primary" id="btn-new-tx">${icon('add')}Add transaction</button>
      </div>
    </div>

    <div class="card">
      <div class="toolbar">
        <input type="search" class="form-input" placeholder="Search description or category" id="tx-search" aria-label="Search">
        <select class="form-select" id="tx-filter-type" aria-label="Type">
          <option value="">All types</option>
          <option value="income">Income</option>
          <option value="expense">Expense</option>
          <option value="borrowed">Borrowed</option>
          <option value="lent">Lent</option>
          <option value="repaid">Paid back to you</option>
        </select>
        <select class="form-select" id="tx-filter-category" aria-label="Category">
          <option value="">All categories</option>
        </select>
        <select class="form-select" id="tx-filter-date" aria-label="Period">
          <option value="">All time</option>
          <option value="current_month">This month</option>
          <option value="last_30">Last 30 days</option>
          <option value="last_90">Last 90 days</option>
        </select>
      </div>

      <div id="tx-list" class="rows"><div class="empty-state">Loading…</div></div>

      <div id="tx-pagination" class="pager">
        <span id="tx-count-label">Showing 0 of 0</span>
        <div class="actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-prev-page" disabled>Previous</button>
          <span id="tx-page-label" class="amount">Page 1</span>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-next-page" disabled>Next</button>
        </div>
      </div>
    </div>
  `;

  // Append Modal HTML to body
  document.getElementById('tx-modal')?.remove();
  document.body.insertAdjacentHTML('beforeend', `
    <div id="tx-modal" class="modal-overlay hidden">
      <div class="modal-content" role="dialog" aria-labelledby="tx-modal-title">
        <div class="modal-header">
          <h3 class="modal-title" id="tx-modal-title">New transaction</h3>
          <button type="button" class="icon-btn" id="btn-close-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form id="tx-form" class="modal-body">
          <div class="form-group">
            <label class="form-label" for="tx-amount">Amount (₱)</label>
            <input type="number" step="0.01" min="0.01" inputmode="decimal" class="form-input" id="tx-amount" placeholder="0.00" required>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="tx-type">Type</label>
              <select class="form-select" id="tx-type" required>
                <option value="expense">Expense</option>
                <option value="income">Income</option>
                <option value="borrowed">Borrowed money (I owe it)</option>
                <option value="lent">Money lent (they owe me)</option>
                <option value="repaid">Paid back to me</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="tx-date">Date</label>
              <input type="date" class="form-input" id="tx-date" required>
            </div>
          </div>
          <div class="form-group hidden" id="tx-owed-group">
            <label class="form-label" for="tx-owed">Where is this debt listed?</label>
            <select class="form-select" id="tx-owed"></select>
          </div>
          <div class="form-group hidden" id="tx-loan-group">
            <label class="form-label" for="tx-loan" id="tx-loan-label">Who did you lend it to?</label>
            <select class="form-select" id="tx-loan"></select>
          </div>
          <div class="form-group hidden" id="tx-loan-name-group">
            <label class="form-label" for="tx-loan-name">Their name</label>
            <input type="text" class="form-input" id="tx-loan-name" maxlength="100" placeholder="e.g. Ana">
          </div>
          <span class="form-hint hidden" id="tx-type-hint"></span>
          <div class="form-group hidden" id="tx-pays-group">
            <label class="form-label" for="tx-pays">This pays for (optional)</label>
            <select class="form-select" id="tx-pays"></select>
            <span class="form-hint">Marks the bill paid, lowers the debt, or updates the goal.</span>
          </div>
          <div class="form-group" id="tx-category-group">
            <label class="form-label" for="tx-category">Category</label>
            <select class="form-select" id="tx-category" required>
              <option value="">Select a category</option>
            </select>
            ${categoryShortcut()}
          </div>
          <div class="form-group">
            <label class="form-label" for="tx-description">Description</label>
            <input type="text" class="form-input" id="tx-description" placeholder="e.g. Monthly salary, groceries" required>
          </div>
          ${walletField('tx-wallet')}
          <span class="form-hint hidden" id="tx-linked-hint"></span>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" id="btn-cancel-modal">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-save-tx">Save transaction</button>
          </div>
        </form>
      </div>
    </div>
  `);

  // State
  let categoriesCache: Category[] = [];
  let currentTransactions: Transaction[] = [];
  let editingTxId: number | null = null;
  /** The entry being edited was already money lent or paid back. */
  let editingLending = false;
  const limit = 20;
  let offset = 0;
  let totalCount = 0;
  let debounceTimeout: any = null;

  const getActiveFilters = () => {
    const searchInput = document.getElementById('tx-search') as HTMLInputElement | null;
    const typeSelect = document.getElementById('tx-filter-type') as HTMLSelectElement | null;
    const dateSelect = document.getElementById('tx-filter-date') as HTMLSelectElement | null;
    const categoryFilter = document.getElementById('tx-filter-category') as HTMLSelectElement | null;

    const search = searchInput?.value.trim() || undefined;
    const type = typeSelect?.value || undefined;
    const range = dateRange(dateSelect?.value || '');

    return {
      search,
      type,
      category_id: categoryFilter?.value || undefined,
      from: range.from,
      to: range.to,
      limit: String(limit),
      offset: String(offset),
    };
  };

  const loadTransactions = async () => {
    try {
      const params = getActiveFilters();
      const response = await api.getTransactions(params as Record<string, string>);
      currentTransactions = response.data ?? [];
      totalCount = response.total ?? currentTransactions.length;

      const list = document.getElementById('tx-list');
      const countLabel = document.getElementById('tx-count-label');
      const pageLabel = document.getElementById('tx-page-label');
      const prevBtn = document.getElementById('btn-prev-page') as HTMLButtonElement | null;
      const nextBtn = document.getElementById('btn-next-page') as HTMLButtonElement | null;

      if (!list) return;

      // The last row of the last page was just deleted: step back a page.
      if (currentTransactions.length === 0 && offset > 0) {
        offset = Math.max(0, offset - limit);
        await loadTransactions();
        return;
      }

      if (countLabel) {
        const start = totalCount === 0 ? 0 : offset + 1;
        const end = Math.min(offset + limit, totalCount);
        countLabel.textContent = `Showing ${start}–${end} of ${totalCount}`;
      }

      if (pageLabel) {
        const currentPage = Math.floor(offset / limit) + 1;
        const totalPages = Math.max(1, Math.ceil(totalCount / limit));
        pageLabel.textContent = `Page ${currentPage} of ${totalPages}`;
      }

      if (prevBtn) prevBtn.disabled = offset === 0;
      if (nextBtn) nextBtn.disabled = offset + limit >= totalCount;

      if (currentTransactions.length === 0) {
        list.innerHTML = '<div class="empty-state">No transactions match your search or filter.</div>';
        return;
      }

      let day = '';
      list.innerHTML = currentTransactions.map((t: Transaction) => {
        const heading = t.date.slice(0, 10) === day ? '' : `<div class="day-heading">${parseDate(t.date).toLocaleDateString('en-US', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })}</div>`;
        day = t.date.slice(0, 10);
        return `
          ${heading}
          <div class="row has-actions">
            <span class="tile">${escapeHtml(entryCategory(t).icon)}</span>
            <div>
              <div class="row-title">${escapeHtml(t.description ?? '—')}</div>
              <div class="row-meta">
                <span>${escapeHtml(entryCategory(t).name)}</span>
                ${t.wallet_name ? `<span>${escapeHtml(t.wallet_name)}</span>` : ''}
              </div>
            </div>
            <div class="row-end">
              ${entryAmount(t)}
              <span class="row-end">
                <button type="button" class="icon-btn edit-tx" data-id="${t.id}" aria-label="Edit transaction" title="Edit">${icon('edit')}</button>
                <button type="button" class="icon-btn danger delete-tx" data-id="${t.id}" aria-label="Delete transaction" title="Delete">${icon('trash')}</button>
              </span>
            </div>
          </div>
        `;
      }).join('');

      // Attach edit listeners
      document.querySelectorAll('.edit-tx').forEach(btn => {
        btn.addEventListener('click', (e) => {
          const id = Number((e.currentTarget as HTMLButtonElement).dataset.id);
          const tx = currentTransactions.find(t => t.id === id);
          if (tx) openModal(tx);
        });
      });

      // Attach delete listeners
      document.querySelectorAll('.delete-tx').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const id = (e.currentTarget as HTMLButtonElement).dataset.id;
          const tx = currentTransactions.find(t => t.id === Number(id));
          const effect = tx?.from_bill ? ' The bill it paid will be marked as unpaid again.'
            : tx?.debt_id ? (tx.type === 'borrowed' ? ' The amount will be taken off the debt.' : ' The amount will be added back to the debt.')
            : tx?.savings_goal_id ? (tx.type === 'expense' ? ' The amount will be taken out of the savings goal.' : ' The amount will be put back into the savings goal.')
            : tx?.reserve_id ? ' The amount will be set aside again.'
            : tx?.loan_id ? (tx.type === 'lent' ? ' It will no longer be owed to you.' : ' It will be owed to you again.')
            : '';
          if (id && confirm(`Delete this transaction?${effect}`)) {
            try {
              await api.deleteTransaction(Number(id));
              showToast('Transaction deleted', 'success');
              loadTransactions();
            } catch {
              showToast('Failed to delete transaction', 'error');
            }
          }
        });
      });
    } catch (err) {
      console.error(err);
      showToast('Failed to load transactions', 'error');
    }
  };

  const loadCategories = async () => {
    try {
      categoriesCache = await api.getCategories();
      populateCategoryDropdown(categoriesCache);
      const filter = document.getElementById('tx-filter-category') as HTMLSelectElement | null;
      if (filter) {
        const chosen = filter.value;
        filter.innerHTML = '<option value="">All categories</option>' + categoriesCache
          .map((c) => `<option value="${c.id}">${c.icon ? escapeHtml(c.icon) + ' ' : ''}${escapeHtml(c.name)}</option>`)
          .join('');
        filter.value = categoriesCache.some((c) => String(c.id) === chosen) ? chosen : '';
      }
    } catch (err) {
      console.error(err);
    }
  };

  const populateCategoryDropdown = (categories: Category[], selectedType?: EntryType) => {
    const select = document.getElementById('tx-category') as HTMLSelectElement | null;
    if (!select) return;

    let filtered = categories;
    if (selectedType) {
      filtered = categories.filter(c => c.type === selectedType || c.type === 'both');
    }

    select.innerHTML = '<option value="">Select a category</option>' +
      filtered.map((c: Category) => `<option value="${c.id}">${c.icon ? escapeHtml(c.icon) + ' ' : ''}${escapeHtml(c.name)}</option>`).join('');
  };

  document.getElementById('btn-categories')?.addEventListener('click', () => {
    openCategoryManager(() => {
      void loadCategories();
      void loadTransactions();
    });
  });

  // Wire search and filter inputs
  const searchInput = document.getElementById('tx-search');
  searchInput?.addEventListener('input', () => {
    clearTimeout(debounceTimeout);
    debounceTimeout = setTimeout(() => {
      offset = 0;
      loadTransactions();
    }, 250);
  });

  document.getElementById('tx-filter-type')?.addEventListener('change', () => {
    offset = 0;
    loadTransactions();
  });

  document.getElementById('tx-filter-category')?.addEventListener('change', () => {
    offset = 0;
    loadTransactions();
  });

  document.getElementById('tx-filter-date')?.addEventListener('change', () => {
    offset = 0;
    loadTransactions();
  });

  // Wire pagination buttons
  document.getElementById('btn-prev-page')?.addEventListener('click', () => {
    if (offset >= limit) {
      offset -= limit;
      loadTransactions();
    }
  });

  document.getElementById('btn-next-page')?.addEventListener('click', () => {
    if (offset + limit < totalCount) {
      offset += limit;
      loadTransactions();
    }
  });

  // Modal logic
  const modal = document.getElementById('tx-modal');
  const modalTitle = document.getElementById('tx-modal-title');
  const saveBtn = document.getElementById('btn-save-tx');
  const typeSelect = document.getElementById('tx-type') as HTMLSelectElement | null;

  const walletSelect = document.getElementById('tx-wallet') as HTMLSelectElement;
  const paysSelect = document.getElementById('tx-pays') as HTMLSelectElement;
  const paysGroup = document.getElementById('tx-pays-group')!;
  const linkedHint = document.getElementById('tx-linked-hint')!;

  // What a new expense can pay, keyed by the option value ("bill:3").
  interface Payable { group: string; name: string; amount?: number; category_id?: number | null }
  let payables = new Map<string, Payable>();

  // The debt that new borrowed money adds to.
  const owedSelect = document.getElementById('tx-owed') as HTMLSelectElement;
  const fillOwed = (debts: { id: number; name: string }[]) => {
    const chosen = owedSelect.value;
    owedSelect.innerHTML = `<option value="">Choose one</option>
      <option value="new">Nowhere yet, add it to my debts</option>
      ${debts.map((d) => `<option value="${d.id}">Add it to ${escapeHtml(d.name)}</option>`).join('')}
      <option value="listed">Already in my debts or bills</option>`;
    owedSelect.value = chosen;
  };

  // Whose loan money lent or paid back belongs to.
  const loanSelect = document.getElementById('tx-loan') as HTMLSelectElement;
  const loanName = document.getElementById('tx-loan-name') as HTMLInputElement;
  let loans: Loan[] = [];
  let loansLoaded = false;
  const lendingType = () => typeSelect?.value === 'lent' || typeSelect?.value === 'repaid';

  const showLoanName = () => {
    const needed = typeSelect?.value === 'lent' && loanSelect.value === 'new' && !loanSelect.disabled;
    document.getElementById('tx-loan-name-group')!.classList.toggle('hidden', !needed);
    loanName.required = needed;
  };
  const fillLoans = () => {
    const chosen = loanSelect.value;
    const lent = typeSelect?.value === 'lent';
    const offered = loans.filter((l) => (lent ? !l.forgiven : l.owed > 0));
    loanSelect.innerHTML = `<option value="">${lent || offered.length || !loansLoaded ? 'Choose one' : 'Nobody owes you anything yet'}</option>
      ${offered.map((l) => `<option value="${l.id}">${escapeHtml(l.name)}${l.owed > 0 ? ` (owes ${peso(l.owed)})` : ''}</option>`).join('')}
      ${lent ? '<option value="new">Someone new</option>' : ''}`;
    if ([...loanSelect.options].some((o) => o.value === chosen)) loanSelect.value = chosen;
    else if (lent && loansLoaded && !offered.length) loanSelect.value = 'new';
    showLoanName();
  };
  const loadLoans = async () => {
    try {
      loans = (await api.getLoans()).data;
      loansLoaded = true;
      fillLoans();
    } catch (err) {
      console.error(err);
    }
  };
  loanSelect.addEventListener('change', showLoanName);

  /** Shows the fields that the chosen type uses. */
  const showTypeFields = (linked = false) => {
    const borrowed = typeSelect?.value === 'borrowed';
    const lending = lendingType();
    const lent = typeSelect?.value === 'lent';
    const editing = editingTxId !== null;
    document.getElementById('tx-category-group')!.classList.toggle('hidden', borrowed || lending);
    // A required field that is hidden would block saving.
    setCategoryNeeded(!borrowed && !lending && !linked);
    document.getElementById('tx-owed-group')!.classList.toggle('hidden', !borrowed || editing);
    owedSelect.required = borrowed && !editing;
    // An entry whose person was removed from the list can stay without one.
    const orphan = editing && editingLending && !linked;
    document.getElementById('tx-loan-group')!.classList.toggle('hidden', !lending || linked);
    document.getElementById('tx-loan-label')!.textContent = lent ? 'Who did you lend it to?' : 'Who paid you back?';
    loanSelect.disabled = !lending || linked;
    loanSelect.required = lending && !linked && !orphan;
    fillLoans();
    const hint = document.getElementById('tx-type-hint')!;
    hint.classList.toggle('hidden', !borrowed && !lending);
    hint.textContent = lending
      ? lent ? 'Taken out of your balance, not counted as spending.' : 'Added to your balance, not counted as income.'
      : `Added to your balance, not counted as income.${
      editing && !linked ? ' If you still owe it, list it in Debts or Bills too.' : ''}`;
    (document.getElementById('tx-description') as HTMLInputElement).placeholder =
      borrowed ? 'e.g. GLoan, loan from a friend' : lending ? 'Optional, e.g. for a hospital bill' : 'e.g. Monthly salary, groceries';
    (document.getElementById('tx-description') as HTMLInputElement).required = !lending;
  };

  /** A payment can be left without a category; the thing it pays supplies one. */
  const setCategoryNeeded = (needed: boolean) => {
    const select = document.getElementById('tx-category') as HTMLSelectElement;
    select.required = needed;
  };

  const loadPayables = async () => {
    paysSelect.innerHTML = '';
    paysGroup.classList.add('hidden');
    try {
      const [bills, debts, savings, reserves] = await Promise.all([
        api.getBills(), api.getDebts(), api.getSavings(), api.getReserves(),
      ]);
      fillOwed(debts.data ?? []);
      payables = new Map<string, Payable>([
        ...bills.data.filter((b) => b.status === 'pending').map((b): [string, Payable] => [
          `bill:${b.id}`, { group: 'Bills and things to buy', name: b.name, amount: b.amount, category_id: b.category_id }]),
        ...(debts.data ?? []).filter((d) => d.current_balance > 0).map((d): [string, Payable] => [
          `debt:${d.id}`, { group: 'Debts', name: d.name, amount: Math.min(d.minimum_payment, d.current_balance) }]),
        ...(savings.data ?? []).map((g): [string, Payable] => [`goal:${g.id}`, { group: 'Savings goals', name: g.name }]),
        ...reserves.data.filter((r) => r.amount > 0).map((r): [string, Payable] => [
          `reserve:${r.id}`, { group: 'Set aside', name: r.name }]),
      ]);
      const groups = [...new Set([...payables.values()].map((v) => v.group))];
      paysSelect.innerHTML = '<option value="">Nothing in particular</option>' + groups.map((group) => `
        <optgroup label="${escapeHtml(group)}">
          ${[...payables].filter(([, v]) => v.group === group)
            .map(([key, v]) => `<option value="${key}">${escapeHtml(v.name)}</option>`).join('')}
        </optgroup>
      `).join('');
      // The dialog may have been switched to income or an edit meanwhile.
      const relevant = editingTxId === null && typeSelect?.value === 'expense' && payables.size > 0;
      paysGroup.classList.toggle('hidden', !relevant);
    } catch (err) {
      console.error(err);
    }
  };

  paysSelect.addEventListener('change', () => {
    const chosen = payables.get(paysSelect.value);
    const amount = document.getElementById('tx-amount') as HTMLInputElement;
    const description = document.getElementById('tx-description') as HTMLInputElement;
    const category = document.getElementById('tx-category') as HTMLSelectElement;
    setCategoryNeeded(!chosen);
    // A goal's payments are always filed under Savings.
    category.disabled = paysSelect.value.startsWith('goal:');
    if (!chosen) return;
    if (chosen.amount) amount.value = String(chosen.amount);
    description.value = chosen.name;
    if (chosen.category_id) category.value = String(chosen.category_id);
  });

  const categorySelect = document.getElementById('tx-category') as HTMLSelectElement;
  // Only expense categories can be managed.
  const showShortcut = () => {
    categorySelect.parentElement!.querySelector('[data-manage-categories]')!
      .classList.toggle('hidden', typeSelect?.value !== 'expense');
  };
  wireCategoryShortcut(categorySelect, async () => {
    const chosen = categorySelect.selectedOptions[0];
    await loadCategories();
    populateCategoryDropdown(categoriesCache, typeSelect?.value as EntryType);
    // An edited payment can sit in a category the list for its type does not offer.
    if (chosen?.value && categoriesCache.some((c) => String(c.id) === chosen.value)
      && !categorySelect.querySelector(`option[value="${chosen.value}"]`)) {
      categorySelect.add(new Option(chosen.text, chosen.value));
    }
    void loadTransactions();
  });

  typeSelect?.addEventListener('change', () => {
    showShortcut();
    populateCategoryDropdown(categoriesCache, typeSelect.value as EntryType);
    paysSelect.value = '';
    showTypeFields();
    (document.getElementById('tx-category') as HTMLSelectElement).disabled = false;
    paysGroup.classList.toggle('hidden', editingTxId !== null || typeSelect.value !== 'expense' || !payables.size);
  });

  const openModal = (tx?: Transaction) => {
    editingTxId = tx?.id ?? null;
    editingLending = tx?.type === 'lent' || tx?.type === 'repaid';
    if (modal) modal.classList.remove('hidden');

    if (modalTitle) modalTitle.textContent = tx ? 'Edit transaction' : 'New transaction';
    if (saveBtn) saveBtn.textContent = tx ? 'Update transaction' : 'Save transaction';

    const typeInput = document.getElementById('tx-type') as HTMLSelectElement;
    const dateInput = document.getElementById('tx-date') as HTMLInputElement;
    const amountInput = document.getElementById('tx-amount') as HTMLInputElement;
    const descInput = document.getElementById('tx-description') as HTMLInputElement;

    const linkedTo = !tx ? '' : tx.from_bill ? 'a bill' : tx.debt_id ? 'a debt'
      : tx.savings_goal_id ? 'a savings goal' : tx.reserve_id ? 'set-aside money' : tx.loan_id ? 'money you lent' : '';
    // Switching a payment between income and expense would cut it loose.
    typeInput.disabled = !!linkedTo;
    linkedHint.textContent = linkedTo ? `Linked to ${linkedTo}. Changing the amount updates it too.` : '';
    linkedHint.classList.toggle('hidden', !linkedTo);
    categorySelect.disabled = false;
    paysGroup.classList.add('hidden');
    paysSelect.value = '';
    void fillWalletSelect(walletSelect, tx ? tx.wallet_id ?? null : undefined);
    owedSelect.value = '';
    fillOwed([]);
    if (!tx) void loadPayables();
    loanSelect.value = '';
    void loadLoans();

    if (tx) {
      typeInput.value = tx.type;
      populateCategoryDropdown(categoriesCache, tx.type);
      dateInput.value = tx.date ? tx.date.substring(0, 10) : todayString();
      amountInput.value = String(tx.amount);
      // A payment can sit in a category the list for its type does not offer.
      const id = tx.category_id;
      if (id && !categorySelect.querySelector(`option[value="${id}"]`)) {
        categorySelect.add(new Option(tx.category_name ?? 'Current category', String(id)));
      }
      categorySelect.value = id ? String(id) : '';
      descInput.value = tx.description || '';
    } else {
      typeInput.value = 'expense';
      populateCategoryDropdown(categoriesCache, 'expense');
      dateInput.value = todayString();
      amountInput.value = '';
      categorySelect.value = '';
      descInput.value = '';
    }
    showShortcut();
    showTypeFields(!!linkedTo);
  };

  const closeModal = () => {
    if (modal) modal.classList.add('hidden');
    (document.getElementById('tx-form') as HTMLFormElement)?.reset();
    editingTxId = null;
  };

  document.getElementById('btn-new-tx')?.addEventListener('click', () => openModal());
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-cancel-modal')?.addEventListener('click', closeModal);

  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  // Form submission (handles both Create and Edit)
  document.getElementById('tx-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const typeRaw = (document.getElementById('tx-type') as HTMLSelectElement).value;
    const dateVal = (document.getElementById('tx-date') as HTMLInputElement).value;
    const amountVal = parseFloat((document.getElementById('tx-amount') as HTMLInputElement).value);
    const catVal = (document.getElementById('tx-category') as HTMLSelectElement).value;
    const descVal = (document.getElementById('tx-description') as HTMLInputElement).value.trim();

    if (!ENTRY_TYPES.includes(typeRaw as EntryType)) { showToast('Invalid transaction type', 'error'); return; }
    if (isNaN(amountVal) || amountVal <= 0) { showToast('Amount must be greater than ₱0', 'error'); return; }
    const paying = editingTxId === null && typeRaw === 'expense' ? paysSelect.value : '';
    const required = (document.getElementById('tx-category') as HTMLSelectElement).required;
    if (!catVal && required) { showToast('Please select a category', 'error'); return; }
    const lending = lendingType();
    if (!descVal && !lending) { showToast('Please enter a description', 'error'); return; }
    if (!dateVal) { showToast('Please select a date', 'error'); return; }

    const submitBtn = document.getElementById('btn-save-tx') as HTMLButtonElement;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      const categoryId = catVal ? parseInt(catVal) : undefined;
      const wallet = walletValue(walletSelect);
      const record = {
        type: typeRaw as EntryType,
        date: dateVal,
        amount: amountVal,
        category_id: categoryId ?? null,
        // Left out when empty: the server words it, or keeps what was there.
        description: descVal || undefined,
        wallet_id: wallet,
        ...(!lending || loanSelect.disabled || !loanSelect.value ? {}
          : loanSelect.value === 'new' ? { new_loan: { name: loanName.value.trim() } } : { loan_id: Number(loanSelect.value) }),
      };
      const details = { date: dateVal, wallet_id: wallet, category_id: categoryId, description: descVal };
      const [kind, targetId] = paying.split(':');
      const target = Number(targetId);

      if (editingTxId !== null) {
        await api.updateTransaction(editingTxId, record);
        showToast('Transaction updated successfully!', 'success');
      } else if (kind === 'bill') {
        await api.payOrBuyItem(target, true, { ...details, amount: amountVal });
        showToast('Added, and the bill is marked as paid', 'success');
      } else if (kind === 'debt') {
        await api.payDebt(target, amountVal, details);
        showToast('Added, and the debt is lowered', 'success');
      } else if (kind === 'goal') {
        await api.contributeSavings(target, amountVal, true, details);
        showToast('Added to the savings goal', 'success');
      } else if (kind === 'reserve') {
        await api.spendReserve(target, amountVal, details);
        showToast('Added from your set-aside money', 'success');
      } else {
        const owed = typeRaw === 'borrowed' ? owedSelect.value : '';
        await api.createTransaction({
          ...record,
          ...(owed === 'new' ? { new_debt: true } : Number(owed) ? { debt_id: Number(owed) } : {}),
        });
        showToast(owed === 'new' ? 'Added, and listed in Debts. Set its interest and payments there.'
          : Number(owed) ? 'Added, and the debt is raised'
          : typeRaw === 'lent' ? 'Added. See who owes you on the Debts page.' : 'Transaction added successfully!', 'success');
      }
      closeModal();
      loadTransactions();
    } catch (err: any) {
      showToast(err.message || 'Failed to save transaction', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = editingTxId ? 'Update transaction' : 'Save transaction';
    }
  });

  // CSV Export
  document.getElementById('btn-export-csv')?.addEventListener('click', async () => {
    try {
      showToast('Generating CSV export...', 'info');
      // Page through every transaction matching the current filters.
      const params = getActiveFilters();
      params.limit = '200';
      const txs: Transaction[] = [];
      let total = 0;
      do {
        params.offset = String(txs.length);
        const res = await api.getTransactions(params as Record<string, string>);
        total = res.total;
        if (!res.data?.length) break;
        txs.push(...res.data);
      } while (txs.length < total);

      if (txs.length === 0) {
        showToast('No transactions to export', 'error');
        return;
      }

      await saveTextFile(
        `OneHarbor_Transactions_${todayString()}.csv`,
        transactionsToCsv(txs),
        'text/csv;charset=utf-8;',
      );
      showToast(`Exported ${txs.length} transactions`, 'success');
    } catch (err) {
      console.error(err);
      showToast('Failed to export CSV', 'error');
    }
  });

  await loadCategories();
  await loadTransactions();

  // The "+" tab and the Overview button link here with ?new=1.
  if (window.location.hash.includes('new=1')) {
    window.history.replaceState(null, '', '#transactions');
    openModal();
  }
};
