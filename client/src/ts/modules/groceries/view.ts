import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { peso } from '../../utils/format.js';
import { AISLES, UNITS, formatQuantity } from './utils.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import type { Aisle, GroceryItem, GrocerySuggestion } from './types.js';

const sumPrice = (items: GroceryItem[]) => items.reduce((total, item) => total + item.price, 0);

export const renderGroceries = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();

  container.innerHTML = `
    <div id="groceries-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Groceries</h2>
          <p class="page-subtitle">Everything you need to buy, checked off as it goes in the cart.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-finish" disabled>${icon('check')}Finish shopping</button>
      </div>

      <section class="stat-row">
        <div class="stat"><div class="stat-label">Still to get</div><div class="stat-value" id="stat-remaining">—</div></div>
        <div class="stat"><div class="stat-label">Estimated total</div><div class="stat-value" id="stat-estimate">—</div></div>
        <div class="stat"><div class="stat-label">In the cart</div><div class="stat-value" id="stat-cart">—</div></div>
      </section>

      <section class="card">
        <form id="grocery-add" class="add-bar" autocomplete="off">
          <input type="text" id="add-name" class="form-input add-name" placeholder="Add an item, e.g. Rice" aria-label="Item name" maxlength="150" required />
          <input type="number" id="add-qty" class="form-input add-qty" placeholder="Qty" aria-label="Quantity" value="1" min="0.01" step="any" inputmode="decimal" />
          <input type="text" id="add-unit" class="form-input add-unit" placeholder="Unit" aria-label="Unit" list="unit-options" maxlength="30" />
          <input type="number" id="add-price" class="form-input add-price" placeholder="₱ est." aria-label="Estimated price" min="0" step="0.01" inputmode="decimal" />
          <button type="submit" class="btn btn-primary">${icon('add')}Add</button>
          <datalist id="unit-options">${UNITS.map((u) => `<option value="${escapeHtml(u)}"></option>`).join('')}</datalist>
        </form>
        <div id="suggestions" class="chips suggestions hidden"></div>
      </section>

      <section class="card">
        <div id="grocery-list" class="rows"><div class="empty-state">Loading…</div></div>
      </section>
    </div>
  `;

  const root = document.getElementById('groceries-root')!;
  const alive = () => root.isConnected;
  let items: GroceryItem[] = [];
  let suggestions: GrocerySuggestion[] = [];

  // ── Edit dialog ────────────────────────────────────────────────────────────
  const editModal = createViewModal({
    title: 'Edit item',
    form: true,
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="edit-name">Name</label>
        <input type="text" id="edit-name" class="form-input" maxlength="150" required />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="edit-qty">Quantity</label>
          <input type="number" id="edit-qty" class="form-input" min="0.01" step="any" inputmode="decimal" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="edit-unit">Unit</label>
          <input type="text" id="edit-unit" class="form-input" list="unit-options" maxlength="30" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="edit-price">Estimated price (₱)</label>
          <input type="number" id="edit-price" class="form-input" min="0" step="0.01" inputmode="decimal" />
        </div>
        <div class="form-group">
          <label class="form-label" for="edit-aisle">Aisle</label>
          <select id="edit-aisle" class="form-select">${AISLES.map((a) => `<option value="${a.key}">${escapeHtml(a.label)}</option>`).join('')}</select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="edit-note">Note (optional)</label>
        <input type="text" id="edit-note" class="form-input" maxlength="300" placeholder="Brand, size, where to find it" />
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Save changes</button>
      </div>
    `,
  });
  let editingId: number | null = null;
  const field = <T extends HTMLElement>(modalBody: HTMLElement, id: string) => modalBody.querySelector<T>(`#${id}`)!;

  const openEdit = (item: GroceryItem) => {
    editingId = item.id;
    field<HTMLInputElement>(editModal.body, 'edit-name').value = item.name;
    field<HTMLInputElement>(editModal.body, 'edit-qty').value = String(item.quantity);
    field<HTMLInputElement>(editModal.body, 'edit-unit').value = item.unit ?? '';
    field<HTMLInputElement>(editModal.body, 'edit-price').value = item.price ? String(item.price) : '';
    field<HTMLSelectElement>(editModal.body, 'edit-aisle').value = item.aisle;
    field<HTMLInputElement>(editModal.body, 'edit-note').value = item.note ?? '';
    editModal.open();
    field<HTMLInputElement>(editModal.body, 'edit-name').focus();
  };

  editModal.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (editingId === null) return;
    const body = editModal.body;
    try {
      await api.updateGrocery(editingId, {
        name: field<HTMLInputElement>(body, 'edit-name').value.trim(),
        quantity: Number(field<HTMLInputElement>(body, 'edit-qty').value),
        unit: field<HTMLInputElement>(body, 'edit-unit').value.trim() || null,
        price: Number(field<HTMLInputElement>(body, 'edit-price').value) || 0,
        aisle: field<HTMLSelectElement>(body, 'edit-aisle').value as Aisle,
        note: field<HTMLInputElement>(body, 'edit-note').value.trim() || null,
      });
      editModal.close();
      showToast('Item updated', 'success');
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save item', 'error');
    }
  });

  // ── Finish dialog ──────────────────────────────────────────────────────────
  const finishModal = createViewModal({
    title: 'Finish shopping',
    form: true,
    bodyHtml: `
      <p class="muted" id="finish-summary"></p>
      <div class="form-group">
        <label class="form-label" for="finish-amount">What you paid (₱)</label>
        <input type="number" id="finish-amount" class="form-input" min="0" step="0.01" inputmode="decimal" />
        <span class="form-hint">Recorded as one expense in Groceries. Leave it blank to use the estimate.</span>
      </div>
      <button type="submit" class="btn btn-primary" data-finish="log">Finish and record the expense</button>
      <button type="button" class="btn btn-secondary" data-finish="skip">Finish without recording</button>
    `,
  });

  const openFinish = () => {
    const cart = items.filter((item) => item.is_checked);
    if (cart.length === 0) return;
    const total = sumPrice(cart);
    finishModal.body.querySelector('#finish-summary')!.textContent =
      `${cart.length} checked ${cart.length === 1 ? 'item leaves' : 'items leave'} the list. Items you did not check stay.`;
    field<HTMLInputElement>(finishModal.body, 'finish-amount').value = total > 0 ? String(total) : '';
    finishModal.open();
  };

  const finish = async (logExpense: boolean) => {
    const amountText = field<HTMLInputElement>(finishModal.body, 'finish-amount').value;
    // The amount only matters when it is recorded; a stray value in the box
    // must not stop the trip finishing without an expense.
    const amount = logExpense && amountText !== '' ? Number(amountText) : null;
    try {
      const result = await api.finishShopping(logExpense, amount);
      finishModal.close();
      showToast(result.transaction
        ? `Trip finished. ${peso(result.transaction.amount)} recorded in Groceries.`
        : 'Trip finished', 'success');
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to finish shopping', 'error');
    }
  };
  finishModal.body.addEventListener('submit', (e) => { e.preventDefault(); void finish(true); });
  finishModal.body.querySelector('[data-finish="skip"]')?.addEventListener('click', () => void finish(false));

  // ── Rendering ──────────────────────────────────────────────────────────────
  const renderStats = () => {
    const open = items.filter((item) => !item.is_checked);
    root.querySelector('#stat-remaining')!.textContent = String(open.length);
    root.querySelector('#stat-estimate')!.textContent = peso(sumPrice(items));
    root.querySelector('#stat-cart')!.textContent = peso(sumPrice(items.filter((item) => item.is_checked)));
    (root.querySelector('#btn-finish') as HTMLButtonElement).disabled = open.length === items.length;
  };

  const rowHtml = (item: GroceryItem) => {
    const qty = formatQuantity(item.quantity, item.unit);
    return `
      <div class="row has-actions ${item.is_checked ? 'done' : ''}" data-id="${item.id}">
        <button type="button" class="check ${item.is_checked ? 'done' : ''}" data-action="toggle" aria-label="${item.is_checked ? 'Put back on the list' : 'Check off'} ${escapeHtml(item.name)}">${icon('check')}</button>
        <div>
          <div class="row-title">${escapeHtml(item.name)}${qty ? ` <span class="qty">${escapeHtml(qty)}</span>` : ''}</div>
          ${item.note ? `<div class="row-meta"><span>${escapeHtml(item.note)}</span></div>` : ''}
        </div>
        <div class="row-end">
          ${item.price > 0 ? `<span class="amount">${peso(item.price)}</span>` : ''}
          <span class="row-end">
            <button type="button" class="icon-btn" data-action="edit" aria-label="Edit ${escapeHtml(item.name)}" title="Edit">${icon('edit')}</button>
            <button type="button" class="icon-btn danger" data-action="delete" aria-label="Delete ${escapeHtml(item.name)}" title="Delete">${icon('trash')}</button>
          </span>
        </div>
      </div>`;
  };

  const renderList = () => {
    const list = root.querySelector('#grocery-list')!;
    if (items.length === 0) {
      list.innerHTML = '<div class="empty-state">Your list is empty. Add what you need above, or plan meals and send their ingredients here.</div>';
      return;
    }
    const open = items.filter((item) => !item.is_checked);
    const cart = items.filter((item) => item.is_checked);
    const groups = AISLES
      .map((aisle) => ({ aisle, rows: open.filter((item) => item.aisle === aisle.key) }))
      .filter((group) => group.rows.length > 0);

    list.innerHTML = [
      ...groups.map((group) => `<div class="day-heading">${escapeHtml(group.aisle.label)}</div>${group.rows.map(rowHtml).join('')}`),
      cart.length > 0 ? `<div class="day-heading">In the cart · ${cart.length}</div>${cart.map(rowHtml).join('')}` : '',
    ].join('');
  };

  const renderSuggestions = () => {
    const box = root.querySelector('#suggestions')!;
    box.classList.toggle('hidden', suggestions.length === 0);
    box.innerHTML = suggestions.length === 0 ? '' : `
      <span class="muted suggestions-label">Buy again</span>
      ${suggestions.map((s, i) => `<button type="button" class="chip" data-suggestion="${i}">${icon('add', 14)}${escapeHtml(s.name)}</button>`).join('')}
    `;
  };

  const render = () => {
    if (!alive()) return;
    renderStats();
    renderList();
    renderSuggestions();
  };

  const load = async () => {
    // Suggestions are a convenience: if they fail, the list still shows.
    const again = api.getGrocerySuggestions().catch(() => [] as GrocerySuggestion[]);
    try {
      const list = await api.getGroceries();
      suggestions = await again;
      if (!alive()) return;
      items = list.data;
      render();
    } catch {
      showToast('Failed to load groceries', 'error');
    }
  };

  // ── Actions ────────────────────────────────────────────────────────────────
  root.querySelector('#grocery-list')!.addEventListener('click', async (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    const row = button?.closest<HTMLElement>('[data-id]');
    if (!button || !row) return;
    const item = items.find((entry) => entry.id === Number(row.dataset.id));
    if (!item) return;

    if (button.dataset.action === 'edit') {
      openEdit(item);
    } else if (button.dataset.action === 'toggle') {
      // Update the screen first so the check responds at once; undo on failure.
      item.is_checked = !item.is_checked;
      items = [...items].sort((a, b) => Number(a.is_checked) - Number(b.is_checked) || a.id - b.id);
      render();
      try {
        await api.updateGrocery(item.id, { is_checked: item.is_checked });
      } catch {
        showToast('Failed to update item', 'error');
        await load();
      }
    } else if (button.dataset.action === 'delete') {
      try {
        await api.deleteGrocery(item.id);
        items = items.filter((entry) => entry.id !== item.id);
        render();
      } catch {
        showToast('Failed to delete item', 'error');
      }
    }
  });

  root.querySelector('#grocery-add')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEl = root.querySelector<HTMLInputElement>('#add-name')!;
    const qtyEl = root.querySelector<HTMLInputElement>('#add-qty')!;
    const unitEl = root.querySelector<HTMLInputElement>('#add-unit')!;
    const priceEl = root.querySelector<HTMLInputElement>('#add-price')!;
    const name = nameEl.value.trim();
    if (!name) return;
    try {
      await api.createGrocery({
        name,
        quantity: Number(qtyEl.value) > 0 ? Number(qtyEl.value) : 1,
        unit: unitEl.value.trim() || null,
        price: Number(priceEl.value) || 0,
      });
      nameEl.value = '';
      qtyEl.value = '1';
      unitEl.value = '';
      priceEl.value = '';
      nameEl.focus();
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add item', 'error');
    }
  });

  root.querySelector('#suggestions')!.addEventListener('click', async (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-suggestion]');
    const suggestion = chip ? suggestions[Number(chip.dataset.suggestion)] : undefined;
    if (!suggestion) return;
    try {
      await api.createGrocery({
        name: suggestion.name,
        quantity: suggestion.quantity,
        unit: suggestion.unit,
        price: suggestion.price,
        aisle: suggestion.aisle,
      });
      if (alive()) await load();
    } catch {
      showToast('Failed to add item', 'error');
    }
  });

  root.querySelector('#btn-finish')!.addEventListener('click', openFinish);

  await load();
};
