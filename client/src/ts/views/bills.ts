import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { dueState, formatDate, todayString } from '../utils/date.js';
import { createViewModal, removeViewModals } from '../utils/view-modal.js';
import { fillWalletSelect, walletField, walletValue } from '../utils/wallet-select.js';
import { askChoice } from '../utils/dialog.js';
import { icon } from '../icons.js';
import { categoryShortcut, wireCategoryShortcut } from '../utils/category-manager.js';
import { peso } from '../utils/format.js';
import type { BillItem, Category, CreateBillDTO } from '../types.js';

const fmt = peso;

export const renderBills = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  // Remove any stale modal from a previous visit before re-rendering.
  document.getElementById('bills-modal-overlay')?.remove();
  removeViewModals();

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h2 class="page-title">Bills &amp; Payments</h2>
        <p class="page-subtitle">Bills to pay and things to buy, kept apart from your debts.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-item">${icon('add')}Add item</button>
    </div>

    <section class="stat-row">
      <div class="stat"><div class="stat-label" id="stat-due-label">Due before next payday</div><div class="stat-value" id="stat-due">—</div><div class="stat-note" id="stat-due-note"></div></div>
      <div class="stat"><div class="stat-label">All bills to pay</div><div class="stat-value" id="stat-pending-bills">—</div><div class="stat-note">With every payment left on bills that end</div></div>
      <div class="stat"><div class="stat-label">Things to buy</div><div class="stat-value" id="stat-pending-buy">—</div></div>
    </section>

    <section class="card">
      <div class="segmented scroll" style="margin-bottom: var(--space-md);">
        <button type="button" class="bills-tab" data-tab="all">All pending</button>
        <button type="button" class="bills-tab" data-tab="bill">Bills</button>
        <button type="button" class="bills-tab" data-tab="to_buy">To buy</button>
        <button type="button" class="bills-tab" data-tab="completed">Completed</button>
      </div>
      <div id="bills-list" class="rows"><div class="empty-state">Loading…</div></div>
    </section>
  `;

  // ── Build modal directly on <body> (never inside container.innerHTML) ──────
  // This avoids the fragile "inject-then-move" pattern that caused the modal
  // to sometimes be unreachable when the page-container was mid-animation.
  const billsModal = document.createElement('div');
  billsModal.id = 'bills-modal-overlay';
  billsModal.className = 'modal-overlay hidden';
  billsModal.innerHTML = `
    <div class="modal-content" role="dialog" aria-labelledby="modal-title">
      <div class="modal-header">
        <h3 class="modal-title" id="modal-title">Add item</h3>
        <button type="button" class="icon-btn" id="bills-modal-close" aria-label="Close">${icon('close')}</button>
      </div>
      <form id="bills-form" class="modal-body">
        <div class="segmented" role="radiogroup" aria-label="Type">
          <label class="segment"><input type="radio" name="item_type" value="bill" id="radio-bill" checked><span>Bill to pay</span></label>
          <label class="segment"><input type="radio" name="item_type" value="to_buy" id="radio-buy"><span>To buy</span></label>
        </div>
        <div class="form-group">
          <label class="form-label" for="bill-name">Name</label>
          <input type="text" id="bill-name" class="form-input" placeholder="e.g. Electric bill, internet" required />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="bill-amount">Amount (₱)</label>
            <input type="number" inputmode="decimal" id="bill-amount" class="form-input" placeholder="0.00" step="0.01" min="0" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="bill-due">Due date</label>
            <input type="date" id="bill-due" class="form-input" />
          </div>
        </div>
        <label class="check-line">
          <input type="checkbox" id="bill-repeat">
          <span>Repeats every month (paying it adds next month's)</span>
        </label>
        <div class="form-group hidden" id="bill-left-group">
          <label class="form-label" for="bill-left">Payments left, counting this one (optional)</label>
          <input type="number" inputmode="numeric" id="bill-left" class="form-input" step="1" min="1" max="600" placeholder="Leave empty if it has no end">
          <span class="form-hint" id="bill-left-end"></span>
        </div>
        <div class="form-group">
          <label class="form-label" for="bill-category">Category</label>
          <select id="bill-category" class="form-select">
            <option value="">Uncategorized</option>
          </select>
          <span class="form-hint">The payment counts toward this category's budget.</span>
          ${categoryShortcut()}
        </div>
        <div class="form-group">
          <label class="form-label" for="bill-notes">Notes (optional)</label>
          <textarea id="bill-notes" class="form-input" rows="2"></textarea>
        </div>
        <div class="form-group">
          <span class="form-label">Status</span>
          <div class="segmented" role="radiogroup" aria-label="Status">
            <label class="segment"><input type="radio" name="item_status" value="pending" id="radio-pending" checked><span>Pending</span></label>
            <label class="segment"><input type="radio" name="item_status" value="completed" id="radio-completed"><span>Completed</span></label>
          </div>
          <label class="check-line hidden" id="bill-record-line">
            <input type="checkbox" id="bill-record" checked>
            <span>Record it as an expense in Transactions</span>
          </label>
          <div class="hidden" id="bill-wallet-line">${walletField('bill-wallet', 'Paid from')}</div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" id="bills-form-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="bills-form-submit">Add item</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(billsModal);


  let activeTab: string = 'all';
  let editingId: number | null = null;
  let allItems: BillItem[] = [];
  const categorySelect = billsModal.querySelector('#bill-category') as HTMLSelectElement;

  const loadCategories = async () => {
    try {
      const categories: Category[] = await api.getCategories();
      const selected = categorySelect.value;
      categorySelect.innerHTML = '<option value="">Uncategorized</option>' + categories
        .filter(c => c.type !== 'income')
        .map(c => `<option value="${c.id}">${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</option>`)
        .join('');
      categorySelect.value = selected;
    } catch {
      showToast('Failed to load categories', 'error');
    }
  };

  wireCategoryShortcut(categorySelect, async () => {
    await loadCategories();
    void loadAll();
  });

  // The record option only matters while an item is being marked as completed.
  const recordLine = billsModal.querySelector('#bill-record-line') as HTMLElement;
  const recordBox = billsModal.querySelector('#bill-record') as HTMLInputElement;
  const repeatBox = billsModal.querySelector('#bill-repeat') as HTMLInputElement;
  const walletLine = billsModal.querySelector('#bill-wallet-line') as HTMLElement;
  const leftInput = billsModal.querySelector('#bill-left') as HTMLInputElement;
  const dueInput = billsModal.querySelector('#bill-due') as HTMLInputElement;

  // The end only applies to a repeating item; say which month it falls in.
  const showEnd = () => {
    billsModal.querySelector('#bill-left-group')!.classList.toggle('hidden', !repeatBox.checked);
    const count = Number(leftInput.value);
    const [year, month] = dueInput.value.split('-').map(Number);
    billsModal.querySelector('#bill-left-end')!.textContent = count >= 1 && year
      ? `Last payment: ${new Date(year, month - 2 + count, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`
      : 'For a set period, such as a 12-month installment.';
  };
  [leftInput, dueInput].forEach(el => el.addEventListener('input', showEnd));
  repeatBox.addEventListener('change', showEnd);

  const repeatLabel = (item: BillItem) => {
    if (!item.repeat_monthly) return '';
    // A paid item's count includes the payment just made.
    if (item.status === 'completed' || !item.repeat_left) return 'Repeats monthly';
    if (item.repeat_left === 1) return 'Last payment';
    return `Monthly, ${item.repeat_left} payments left, ${fmt(item.amount * item.repeat_left)} in total`;
  };
  const billWallet = billsModal.querySelector('#bill-wallet') as HTMLSelectElement;
  const showRecordOption = () => {
    const completed = (billsModal.querySelector('#radio-completed') as HTMLInputElement).checked;
    const alreadyDone = allItems.find(i => i.id === editingId)?.status === 'completed';
    const recording = completed && !alreadyDone;
    recordLine.classList.toggle('hidden', !recording);
    walletLine.classList.toggle('hidden', !recording || !recordBox.checked);
  };
  billsModal.querySelectorAll('input[name="item_status"]').forEach(radio => {
    radio.addEventListener('change', showRecordOption);
  });
  recordBox.addEventListener('change', showRecordOption);

  // Resolves to whether to delete the recorded expense, or null to abort.
  const askRemovePayment = async (item: BillItem): Promise<boolean | null> => {
    if (!item.paid_transaction_id) return false;
    const next = item.next_bill_id ? " Next month's copy is removed until you pay it again." : '';
    return askChoice(
      'Reopen item',
      `A ${fmt(item.amount)} expense was recorded when "${item.name}" was completed. Keep it if you are paying again. Remove it if it was marked by mistake.${next}`,
      [
        { label: 'Keep the expense', value: false, style: 'primary' },
        { label: 'Remove the expense', value: true },
      ],
    );
  };

  // The router removes this modal as soon as navigation starts. Check the
  // actual mounted element instead of a module-level render counter: a counter
  // can drift after a route remount and incorrectly reject the live button.
  const isActiveView = () =>
    billsModal.isConnected &&
    document.getElementById('bills-modal-overlay') === billsModal;

  // ── Tabs ─────────────────────────────────────────────────────────────────
  const setActiveTab = (tab: string) => {
    activeTab = tab;
    document.querySelectorAll('.bills-tab').forEach(el => {
      el.classList.toggle('active', (el as HTMLElement).dataset.tab === tab);
    });
    renderList();
  };

  document.querySelectorAll('.bills-tab').forEach(el => {
    el.addEventListener('click', () => setActiveTab((el as HTMLElement).dataset.tab!));
  });

  // ── Load ─────────────────────────────────────────────────────────────────
  const loadAll = async () => {
    try {
      const [res, summary] = await Promise.all([api.getBills(), api.getDashboard().catch(() => null)]);
      if (!isActiveView()) return;
      allItems = res.data;
      const pendingBills = document.getElementById('stat-pending-bills');
      const pendingBuy = document.getElementById('stat-pending-buy');
      if (!pendingBills || !pendingBuy) return;
      pendingBills.textContent = fmt(res.total_pending_bills);
      pendingBuy.textContent = fmt(res.total_pending_to_buy);
      if (summary) {
        const { outlook, period } = summary;
        const due = outlook.due.items.filter((item) => item.source === 'bill');
        const debts = outlook.due.items.length - due.length;
        const set = (id: string, text: string) => { document.getElementById(id)!.textContent = text; };
        set('stat-due-label', `Due before ${formatDate(period.next_payday, { month: 'short', day: 'numeric' })}`);
        set('stat-due', fmt(due.reduce((sum, item) => sum + item.amount, 0)));
        set('stat-due-note', [
          due.length ? `${due.length} to pay` : 'Nothing to pay',
          debts ? `${debts} debt payment${debts === 1 ? '' : 's'} besides` : '',
        ].filter(Boolean).join(' · '));
      }
      renderList();
    } catch {
      showToast('Failed to load bills', 'error');
    }
  };

  const renderList = () => {
    if (!isActiveView()) return;
    const list = document.getElementById('bills-list');
    if (!list) return;
    let items = allItems;
    if (activeTab === 'bill') items = allItems.filter(i => i.item_type === 'bill' && i.status === 'pending');
    else if (activeTab === 'to_buy') items = allItems.filter(i => i.item_type === 'to_buy' && i.status === 'pending');
    else if (activeTab === 'completed') items = allItems.filter(i => i.status === 'completed');
    else items = allItems.filter(i => i.status === 'pending');

    if (items.length === 0) {
      list.innerHTML = `<div class="empty-state">Nothing here yet. ${activeTab !== 'completed' ? 'Use “Add item” to add one.' : ''}</div>`;
      return;
    }

    list.innerHTML = items.map(item => {
      const completed = item.status === 'completed';
      const due = completed ? null : dueState(item.due_date);
      const verb = item.item_type === 'bill' ? 'paid' : 'bought';
      return `
        <div class="row has-actions bill-item ${completed ? 'done' : ''}" data-id="${item.id}">
          ${completed
            ? `<button type="button" class="check done btn-uncheck" data-id="${item.id}" aria-label="Reopen ${escapeHtml(item.name)}" title="Reopen">${icon('check')}</button>`
            : `<button type="button" class="check btn-check" data-id="${item.id}" aria-label="Mark ${escapeHtml(item.name)} as ${verb}" title="Mark as ${verb}">${icon('check')}</button>`}
          <div>
            <div class="row-title">${escapeHtml(item.name)}</div>
            <div class="row-meta">
              <span>${item.item_type === 'bill' ? 'Bill' : 'To buy'}</span>
              <span>${item.due_date ? `Due ${formatDate(item.due_date)}` : 'No due date'}</span>
              ${item.repeat_monthly ? `<span>${repeatLabel(item)}</span>` : ''}
              ${item.category_name ? `<span>${escapeHtml(item.category_icon ?? '')} ${escapeHtml(item.category_name)}</span>` : ''}
              ${due === 'overdue' ? '<span class="badge badge-negative">Overdue</span>' : due === 'soon' ? '<span class="badge badge-warning">Due soon</span>' : ''}
            </div>
            ${item.notes ? `<div class="row-meta" title="${escapeHtml(item.notes)}">${escapeHtml(item.notes.substring(0, 60))}${item.notes.length > 60 ? '…' : ''}</div>` : ''}
          </div>
          <div class="row-end">
            <span class="amount">${fmt(item.amount)}</span>
            <span class="row-end">
              <button type="button" class="icon-btn btn-edit" data-id="${item.id}" aria-label="Edit item" title="Edit">${icon('edit')}</button>
              <button type="button" class="icon-btn danger btn-delete" data-id="${item.id}" aria-label="Delete item" title="Delete">${icon('trash')}</button>
            </span>
          </div>
        </div>
      `;
    }).join('');

    // Wire up action buttons
    list.querySelectorAll('.btn-check').forEach(el => {
      el.addEventListener('click', async () => {
        const item = allItems.find(i => i.id === Number((el as HTMLElement).dataset.id));
        if (!item) return;
        // Nothing to pay: tick it off without asking.
        if (item.amount > 0) openPay(item);
        else await pay(item.id);
      });
    });

    list.querySelectorAll('.btn-uncheck').forEach(el => {
      el.addEventListener('click', async () => {
        const id = Number((el as HTMLElement).dataset.id);
        const item = allItems.find(i => i.id === id);
        if (!item) return;
        const removePayment = await askRemovePayment(item);
        if (removePayment === null) return;
        try {
          await api.updateBill(id, { status: 'pending', remove_payment: removePayment });
          showToast('Marked as pending!', 'info');
          loadAll();
        } catch { showToast('Failed to reopen item', 'error'); }
      });
    });

    list.querySelectorAll('.btn-edit').forEach(el => {
      el.addEventListener('click', () => {
        const id = Number((el as HTMLElement).dataset.id);
        const item = allItems.find(i => i.id === id);
        if (!item) return;
        openModal(item);
      });
    });

    list.querySelectorAll('.btn-delete').forEach(el => {
      el.addEventListener('click', async () => {
        if (!confirm('Delete this item?')) return;
        const id = Number((el as HTMLElement).dataset.id);
        try {
          await api.deleteBill(id);
          showToast('Deleted', 'success');
          loadAll();
        } catch { showToast('Failed to delete', 'error'); }
      });
    });
  };

  // ── Paying ───────────────────────────────────────────────────────────────
  const payModal = createViewModal({
    title: 'Pay',
    form: true,
    bodyHtml: `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="bill-pay-amount">Amount (₱)</label>
          <input type="number" inputmode="decimal" id="bill-pay-amount" class="form-input" step="0.01" min="0.01" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="bill-pay-date">Date</label>
          <input type="date" id="bill-pay-date" class="form-input" required>
        </div>
      </div>
      ${walletField('bill-pay-wallet', 'Paid from')}
      <span class="form-hint">This adds an expense to your transactions.</span>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Record payment</button>
      </div>
    `,
  });
  const payAmount = payModal.body.querySelector<HTMLInputElement>('#bill-pay-amount')!;
  const payDate = payModal.body.querySelector<HTMLInputElement>('#bill-pay-date')!;
  const payWallet = payModal.body.querySelector<HTMLSelectElement>('#bill-pay-wallet')!;
  let payingId: number | null = null;

  const openPay = (item: BillItem) => {
    payingId = item.id;
    payModal.setTitle(`${item.item_type === 'bill' ? 'Pay' : 'Buy'}: ${item.name}`);
    payAmount.value = String(item.amount);
    payDate.value = todayString();
    void fillWalletSelect(payWallet);
    payModal.open();
    payAmount.focus();
  };

  const pay = async (id: number, details: Parameters<typeof api.payOrBuyItem>[2] = {}) => {
    try {
      const { transaction } = await api.payOrBuyItem(id, true, details);
      payModal.close();
      showToast(transaction ? 'Done. Added to your transactions.' : 'Marked as done!', 'success');
      await loadAll();
    } catch { showToast('Failed to update', 'error'); }
  };

  payModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number(payAmount.value);
    if (payingId === null || !(amount > 0)) { showToast('Enter an amount above ₱0', 'error'); return; }
    await pay(payingId, { amount, date: payDate.value || undefined, wallet_id: walletValue(payWallet) });
  });

  // ── Modal ────────────────────────────────────────────────────────────────
  const openModal = (item?: BillItem) => {
    if (!isActiveView()) return;

    editingId = item?.id ?? null;
    const title = billsModal.querySelector('#modal-title') as HTMLElement | null;
    const nameEl = billsModal.querySelector('#bill-name') as HTMLInputElement | null;
    const amtEl = billsModal.querySelector('#bill-amount') as HTMLInputElement | null;
    const dueEl = billsModal.querySelector('#bill-due') as HTMLInputElement | null;
    const notesEl = billsModal.querySelector('#bill-notes') as HTMLTextAreaElement | null;
    const billRadio = billsModal.querySelector('#radio-bill') as HTMLInputElement | null;
    const buyRadio = billsModal.querySelector('#radio-buy') as HTMLInputElement | null;
    const pendingRadio = billsModal.querySelector('#radio-pending') as HTMLInputElement | null;
    const completedRadio = billsModal.querySelector('#radio-completed') as HTMLInputElement | null;
    const submitBtn = billsModal.querySelector('#bills-form-submit') as HTMLButtonElement | null;

    if (!title || !nameEl || !amtEl || !dueEl || !notesEl || !billRadio || !buyRadio || !pendingRadio || !completedRadio || !submitBtn) {
      console.error('Bills modal controls are missing');
      return;
    }

    title.textContent = item ? 'Edit item' : 'Add item';
    submitBtn.textContent = item ? 'Save changes' : 'Add item';

    if (item) {
      nameEl.value = item.name;
      amtEl.value = String(item.amount);
      dueEl.value = item.due_date ? item.due_date.substring(0, 10) : '';
      categorySelect.value = item.category_id ? String(item.category_id) : '';
      notesEl.value = item.notes ?? '';
      if (item.item_type === 'to_buy') buyRadio.checked = true;
      else billRadio.checked = true;
      if (item.status === 'completed') completedRadio.checked = true;
      else pendingRadio.checked = true;
    } else {
      nameEl.value = '';
      amtEl.value = '';
      dueEl.value = '';
      categorySelect.value = '';
      notesEl.value = '';
      billRadio.checked = true;
      pendingRadio.checked = true;
    }

    recordBox.checked = true;
    repeatBox.checked = !!item?.repeat_monthly;
    leftInput.value = item?.repeat_left ? String(item.repeat_left) : '';
    showEnd();
    void fillWalletSelect(billWallet);
    showRecordOption();
    billsModal.classList.remove('hidden');
    nameEl.focus();
  };

  const closeModal = () => {
    billsModal.classList.add('hidden');
    editingId = null;
  };

  // Keep this wired like the other add flows. The modal is mounted on <body>,
  // while the trigger remains in the freshly-rendered page container.
  document.getElementById('btn-add-item')?.addEventListener('click', () => openModal());
  billsModal?.querySelector('#bills-modal-close')?.addEventListener('click', closeModal);
  billsModal?.querySelector('#bills-form-cancel')?.addEventListener('click', closeModal);
  billsModal?.addEventListener('click', e => {
    if ((e.target as HTMLElement).id === 'bills-modal-overlay') closeModal();
  });

  billsModal?.querySelector('#bills-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isActiveView()) return;
    const nameEl = billsModal.querySelector('#bill-name') as HTMLInputElement;
    const amtEl = billsModal.querySelector('#bill-amount') as HTMLInputElement;
    const dueEl = billsModal.querySelector('#bill-due') as HTMLInputElement;
    const notesEl = billsModal.querySelector('#bill-notes') as HTMLTextAreaElement;
    const billRadio = billsModal.querySelector('#radio-bill') as HTMLInputElement;
    const completedRadio = billsModal.querySelector('#radio-completed') as HTMLInputElement;

    const data: CreateBillDTO = {
      item_type: billRadio.checked ? 'bill' : 'to_buy',
      name: nameEl.value.trim(),
      amount: Number(amtEl.value),
      due_date: dueEl.value || null,
      category_id: categorySelect.value ? Number(categorySelect.value) : null,
      notes: notesEl.value.trim() || null,
      repeat_monthly: repeatBox.checked,
      repeat_left: repeatBox.checked && leftInput.value ? Number(leftInput.value) : null,
    };
    const status: 'pending' | 'completed' = completedRadio.checked ? 'completed' : 'pending';

    try {
      const existing = allItems.find(i => i.id === editingId);
      // Completing goes through pay-or-buy, which records the expense.
      const completing = status === 'completed' && existing?.status !== 'completed';
      let id = editingId;
      if (id !== null) {
        let removePayment = false;
        if (existing?.status === 'completed' && status === 'pending') {
          const answer = await askRemovePayment(existing);
          if (answer === null) return;
          removePayment = answer;
        }
        await api.updateBill(id, completing ? data : { ...data, status, remove_payment: removePayment });
      } else {
        id = (await api.createBill(data)).id;
        editingId = id; // a retry after a failed payment must not add it twice
      }
      if (completing) await api.payOrBuyItem(id, recordBox.checked, { wallet_id: walletValue(billWallet) });
      showToast(existing ? 'Item updated!' : 'Item added!', 'success');
      if (!isActiveView()) return;
      closeModal();
      loadAll();
    } catch {
      showToast('Failed to save item', 'error');
    }
  });

  // renderList is declared above; initialize the active tab only after it is
  // available. Calling setActiveTab earlier throws at runtime and prevents the
  // Add Item listener (and every subsequent setup step) from being registered.
  setActiveTab('all');
  loadCategories();
  loadAll();
};
