// The "Set aside" card on the Budget page: money put away by hand for
// something in particular. It stays in the balance but not in "free to spend".
import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from '../utils/sanitize.js';
import { todayString } from '../utils/date.js';
import { createViewModal } from '../utils/view-modal.js';
import { fillWalletSelect, walletField, walletValue } from '../utils/wallet-select.js';
import { icon } from '../icons.js';
import { categoryShortcut, wireCategoryShortcut } from '../utils/category-manager.js';
import { peso } from '../utils/format.js';
import type { Reserve } from '../types.js';

/** `onChange` runs after anything here moves money or changes what is reserved. */
export function mountSetAside(card: HTMLElement, onChange: () => void): { load: () => Promise<void> } {
  card.innerHTML = `
    <div class="card-head">
      <h3>Set aside <small class="muted" id="set-aside-total" style="font-weight: 500;"></small></h3>
      <button type="button" class="btn btn-primary btn-sm" id="btn-add-reserve">${icon('add', 16)}Set money aside</button>
    </div>
    <div id="reserve-list" class="rows"><div class="empty-state">Loading…</div></div>
  `;

  const editModal = createViewModal({
    title: 'Set money aside',
    form: true,
    bodyHtml: `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="reserve-name">What is it for?</label>
          <input type="text" id="reserve-name" class="form-input" maxlength="100" placeholder="e.g. Tuition, car registration" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="reserve-icon">Icon (emoji)</label>
          <input type="text" id="reserve-icon" class="form-input" maxlength="4">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="reserve-amount">Amount set aside (₱)</label>
        <input type="number" inputmode="decimal" id="reserve-amount" class="form-input" step="0.01" min="0" required>
      </div>
      <span class="form-hint">This is not recorded as spending. The money stays in your balance but is left out of “free to spend”.</span>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save</button>
      </div>
    `,
  });

  const useModal = createViewModal({
    title: 'Use set-aside money',
    form: true,
    bodyHtml: `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="use-amount">Amount spent (₱)</label>
          <input type="number" inputmode="decimal" id="use-amount" class="form-input" step="0.01" min="0.01" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="use-date">Date</label>
          <input type="date" id="use-date" class="form-input" required>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="use-category">Category (optional)</label>
        <select class="form-select" id="use-category"></select>
        ${categoryShortcut()}
      </div>
      ${walletField('use-wallet', 'Paid from')}
      <span class="form-hint">This adds an expense to your transactions. It does not use up a category limit.</span>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Record expense</button>
      </div>
    `,
  });

  const input = (root: HTMLElement, id: string) => root.querySelector<HTMLInputElement>(`#${id}`)!;
  const select = (root: HTMLElement, id: string) => root.querySelector<HTMLSelectElement>(`#${id}`)!;

  let reserves: Reserve[] = [];
  let editingId: number | null = null;
  let usingId: number | null = null;

  const load = async () => {
    let total = 0;
    try {
      const response = await api.getReserves();
      reserves = response.data;
      total = response.total;
    } catch {
      showToast('Failed to load set-aside money', 'error');
      return;
    }
    const list = card.querySelector('#reserve-list')!;
    card.querySelector('#set-aside-total')!.textContent = reserves.length ? peso(total) : '';
    list.innerHTML = reserves.length ? reserves.map((r) => `
      <div class="row has-actions">
        <span class="tile">${escapeHtml(r.icon || '📌')}</span>
        <div><div class="row-title">${escapeHtml(r.name)}</div></div>
        <div class="row-end">
          <span class="amount">${peso(r.amount)}</span>
          <span class="row-end">
            ${r.amount > 0 ? `<button type="button" class="btn btn-secondary btn-sm btn-use" data-id="${r.id}">Use</button>` : ''}
            <button type="button" class="icon-btn btn-edit-reserve" data-id="${r.id}" aria-label="Edit ${escapeHtml(r.name)}" title="Add or change">${icon('edit')}</button>
            <button type="button" class="icon-btn danger btn-delete-reserve" data-id="${r.id}" aria-label="Remove ${escapeHtml(r.name)}" title="Remove">${icon('trash')}</button>
          </span>
        </div>
      </div>
    `).join('') : '<div class="empty-state">Nothing set aside. Use this for money you have already promised to something, such as tuition or a trip.</div>';

    const find = (btn: HTMLButtonElement) => reserves.find((r) => r.id === Number(btn.dataset.id));
    list.querySelectorAll<HTMLButtonElement>('.btn-edit-reserve').forEach((btn) => {
      btn.addEventListener('click', () => openEdit(find(btn)));
    });
    list.querySelectorAll<HTMLButtonElement>('.btn-use').forEach((btn) => {
      btn.addEventListener('click', () => {
        const reserve = find(btn);
        if (reserve) void openUse(reserve);
      });
    });
    list.querySelectorAll<HTMLButtonElement>('.btn-delete-reserve').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const reserve = find(btn);
        if (!reserve || !confirm(`Remove "${reserve.name}"? The money becomes free to spend again.`)) return;
        try {
          await api.deleteReserve(reserve.id);
          await load();
          onChange();
        } catch {
          showToast('Failed to remove it', 'error');
        }
      });
    });
  };

  const openEdit = (reserve?: Reserve) => {
    editingId = reserve?.id ?? null;
    editModal.setTitle(reserve ? 'Edit set-aside money' : 'Set money aside');
    input(editModal.body, 'reserve-name').value = reserve?.name ?? '';
    input(editModal.body, 'reserve-icon').value = reserve?.icon ?? '📌';
    input(editModal.body, 'reserve-amount').value = reserve ? String(reserve.amount) : '';
    editModal.open();
    input(editModal.body, reserve ? 'reserve-amount' : 'reserve-name').focus();
  };

  const fillUseCategories = async () => {
    const categories = await api.getCategories();
    select(useModal.body, 'use-category').innerHTML = '<option value="">Uncategorized</option>' + categories
      .filter((c) => c.type !== 'income')
      .map((c) => `<option value="${c.id}">${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</option>`)
      .join('');
  };
  wireCategoryShortcut(select(useModal.body, 'use-category'), async () => {
    await fillUseCategories();
    onChange();
  });

  const openUse = async (reserve: Reserve) => {
    usingId = reserve.id;
    useModal.setTitle(`Use: ${reserve.name}`);
    const amount = input(useModal.body, 'use-amount');
    amount.value = String(reserve.amount);
    amount.max = String(reserve.amount);
    input(useModal.body, 'use-date').value = todayString();
    const category = select(useModal.body, 'use-category');
    category.innerHTML = '<option value="">Uncategorized</option>';
    useModal.open();
    amount.focus();
    await fillWalletSelect(select(useModal.body, 'use-wallet'));
    try {
      await fillUseCategories();
    } catch {
      showToast('Failed to load categories', 'error');
    }
  };

  card.querySelector('#btn-add-reserve')?.addEventListener('click', () => openEdit());

  editModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      name: input(editModal.body, 'reserve-name').value.trim(),
      icon: input(editModal.body, 'reserve-icon').value.trim() || '📌',
      amount: Number(input(editModal.body, 'reserve-amount').value),
    };
    if (!data.name || !(data.amount >= 0)) { showToast('Enter a name and an amount', 'error'); return; }
    try {
      if (editingId === null) await api.createReserve(data);
      else await api.updateReserve(editingId, data);
      editModal.close();
      showToast('Saved', 'success');
      await load();
      onChange();
    } catch (err: any) {
      showToast(err.message || 'Failed to save', 'error');
    }
  });

  useModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = Number(input(useModal.body, 'use-amount').value);
    if (usingId === null || !(amount > 0)) { showToast('Enter an amount above ₱0', 'error'); return; }
    const category = select(useModal.body, 'use-category').value;
    try {
      await api.spendReserve(usingId, amount, {
        date: input(useModal.body, 'use-date').value || undefined,
        category_id: category ? Number(category) : null,
        wallet_id: walletValue(select(useModal.body, 'use-wallet')),
      });
      useModal.close();
      showToast('Recorded in your transactions', 'success');
      await load();
      onChange();
    } catch (err: any) {
      showToast(err.message || 'Failed to record it', 'error');
    }
  });

  return { load };
}
