import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { dateRange, parseDate, todayString } from '../utils/date.js';
import { transactionsToCsv } from '../utils/csv.js';
import { saveTextFile } from '../platform.js';
import { icon } from '../icons.js';
import { peso } from '../utils/format.js';
import type { Transaction, Category } from '../types.js';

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
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="tx-date">Date</label>
              <input type="date" class="form-input" id="tx-date" required>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="tx-category">Category</label>
            <select class="form-select" id="tx-category" required>
              <option value="">Select a category</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="tx-description">Description</label>
            <input type="text" class="form-input" id="tx-description" placeholder="e.g. Monthly salary, groceries" required>
          </div>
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
  const limit = 20;
  let offset = 0;
  let totalCount = 0;
  let debounceTimeout: any = null;

  const getActiveFilters = () => {
    const searchInput = document.getElementById('tx-search') as HTMLInputElement | null;
    const typeSelect = document.getElementById('tx-filter-type') as HTMLSelectElement | null;
    const dateSelect = document.getElementById('tx-filter-date') as HTMLSelectElement | null;

    const search = searchInput?.value.trim() || undefined;
    const type = typeSelect?.value || undefined;
    const range = dateRange(dateSelect?.value || '');

    return {
      search,
      type,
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
            <span class="tile">${escapeHtml(t.category_icon || '•')}</span>
            <div>
              <div class="row-title">${escapeHtml(t.description ?? '—')}</div>
              <div class="row-meta"><span>${escapeHtml(t.category_name || 'Uncategorized')}</span></div>
            </div>
            <div class="row-end">
              <span class="amount ${t.type === 'income' ? 'positive' : ''}">${t.type === 'income' ? '+' : '−'}${peso(t.amount)}</span>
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
          if (id && confirm('Delete this transaction?')) {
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
    } catch (err) {
      console.error(err);
    }
  };

  const populateCategoryDropdown = (categories: Category[], selectedType?: 'income' | 'expense') => {
    const select = document.getElementById('tx-category') as HTMLSelectElement | null;
    if (!select) return;

    let filtered = categories;
    if (selectedType) {
      filtered = categories.filter(c => c.type === selectedType || c.type === 'both');
    }

    select.innerHTML = '<option value="">Select a category</option>' +
      filtered.map((c: Category) => `<option value="${c.id}">${c.icon ? escapeHtml(c.icon) + ' ' : ''}${escapeHtml(c.name)}</option>`).join('');
  };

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

  typeSelect?.addEventListener('change', () => {
    populateCategoryDropdown(categoriesCache, typeSelect.value as 'income' | 'expense');
  });

  const openModal = (tx?: Transaction) => {
    editingTxId = tx?.id ?? null;
    if (modal) modal.classList.remove('hidden');

    if (modalTitle) modalTitle.textContent = tx ? 'Edit transaction' : 'New transaction';
    if (saveBtn) saveBtn.textContent = tx ? 'Update transaction' : 'Save transaction';

    const typeInput = document.getElementById('tx-type') as HTMLSelectElement;
    const dateInput = document.getElementById('tx-date') as HTMLInputElement;
    const amountInput = document.getElementById('tx-amount') as HTMLInputElement;
    const categorySelect = document.getElementById('tx-category') as HTMLSelectElement;
    const descInput = document.getElementById('tx-description') as HTMLInputElement;

    if (tx) {
      typeInput.value = tx.type;
      populateCategoryDropdown(categoriesCache, tx.type);
      dateInput.value = tx.date ? tx.date.substring(0, 10) : todayString();
      amountInput.value = String(tx.amount);
      categorySelect.value = tx.category_id ? String(tx.category_id) : '';
      descInput.value = tx.description || '';
    } else {
      typeInput.value = 'expense';
      populateCategoryDropdown(categoriesCache, 'expense');
      dateInput.value = todayString();
      amountInput.value = '';
      categorySelect.value = '';
      descInput.value = '';
    }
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

    if (typeRaw !== 'income' && typeRaw !== 'expense') { showToast('Invalid transaction type', 'error'); return; }
    if (isNaN(amountVal) || amountVal <= 0) { showToast('Amount must be greater than ₱0', 'error'); return; }
    if (!catVal) { showToast('Please select a category', 'error'); return; }
    if (!descVal) { showToast('Please enter a description', 'error'); return; }
    if (!dateVal) { showToast('Please select a date', 'error'); return; }

    const submitBtn = document.getElementById('btn-save-tx') as HTMLButtonElement;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      if (editingTxId !== null) {
        await api.updateTransaction(editingTxId, {
          type: typeRaw,
          date: dateVal,
          amount: amountVal,
          category_id: parseInt(catVal),
          description: descVal,
        });
        showToast('Transaction updated successfully!', 'success');
      } else {
        await api.createTransaction({
          type: typeRaw,
          date: dateVal,
          amount: amountVal,
          category_id: parseInt(catVal),
          description: descVal,
        });
        showToast('Transaction added successfully!', 'success');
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
