import { api } from '../../api.js';
import { showToast } from '../../main.js';
import { escapeHtml } from '../../utils/sanitize.js';
import { icon } from '../../icons.js';
import { UNITS, formatQuantity } from '../groceries';
import { SLOTS } from './utils.js';
import { createViewModal, removeViewModals } from '../../utils/view-modal.js';
import type { Dish, DishKind, Ingredient, MealSlot } from './types.js';

const slotLabel = (slot: MealSlot) => SLOTS.find((s) => s.key === slot)?.label ?? slot;

export const renderCookbook = async () => {
  const container = document.getElementById('page-container');
  if (!container) return;
  removeViewModals();

  container.innerHTML = `
    <div id="cookbook-root" style="display: contents;">
      <div class="page-header">
        <div>
          <h2 class="page-title">Cookbook</h2>
          <p class="page-subtitle">The dishes you cook or order, with what goes into them.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-add-dish">${icon('add')}Add dish</button>
      </div>

      <section class="card">
        <div class="toolbar">
          <input type="search" id="dish-search" class="form-input" placeholder="Search dishes or ingredients" aria-label="Search dishes or ingredients" />
          <select id="dish-meal" class="form-select" aria-label="Meal type">
            <option value="">All meals</option>
            ${SLOTS.map((s) => `<option value="${s.key}">${s.label}</option>`).join('')}
          </select>
          <button type="button" class="chip" id="dish-favorites" aria-pressed="false">${icon('star', 14)}Favorites</button>
        </div>
        <div id="dish-grid" class="dish-grid"><div class="empty-state">Loading…</div></div>
      </section>
    </div>
  `;

  const root = document.getElementById('cookbook-root')!;
  const alive = () => root.isConnected;
  let dishes: Dish[] = [];
  let search = '';
  let mealFilter = '';
  let favoritesOnly = false;

  // ── Detail dialog ──────────────────────────────────────────────────────────
  const detail = createViewModal({ title: 'Dish', bodyHtml: '', wide: true });
  let viewing: Dish | null = null;

  const openDetail = (dish: Dish) => {
    viewing = dish;
    detail.setTitle(dish.name);
    const meta = [
      dish.kind === 'order' ? 'Ordered or eaten out' : 'Cooked at home',
      dish.prep_minutes != null ? `${dish.prep_minutes} min` : '',
      dish.kind === 'cook' ? `serves ${dish.servings}` : '',
      ...dish.meal_types.map(slotLabel),
    ].filter(Boolean);
    detail.body.innerHTML = `
      <div class="row-meta">${meta.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</div>
      ${dish.ingredients.length > 0 ? `
        <div>
          <h4 class="section-label">Ingredients</h4>
          <ul class="ingredient-list">
            ${dish.ingredients.map((i) => {
              const qty = i.quantity != null ? formatQuantity(i.quantity, i.unit) || '1' : '';
              return `<li><span class="ingredient-qty">${escapeHtml(qty)}</span>${escapeHtml(i.name)}</li>`;
            }).join('')}
          </ul>
        </div>` : '<p class="muted">No ingredients saved for this dish.</p>'}
      ${dish.instructions ? `<div><h4 class="section-label">How to make it</h4><p class="instructions">${escapeHtml(dish.instructions)}</p></div>` : ''}
      ${dish.ingredients.length > 0 ? `
        <form class="to-groceries" id="to-groceries">
          <label class="form-label" for="to-servings">Add ingredients to the grocery list for</label>
          <div class="to-groceries-row">
            <input type="number" id="to-servings" class="form-input" min="1" max="100" step="1" value="${dish.servings}" inputmode="numeric" />
            <span class="muted">${dish.servings === 1 ? 'serving' : 'servings'}</span>
            <button type="submit" class="btn btn-secondary">${icon('groceries')}Add to groceries</button>
          </div>
        </form>` : ''}
      <div class="form-actions">
        <button type="button" class="btn btn-ghost danger-text" id="detail-delete">${icon('trash')}Delete</button>
        <button type="button" class="btn btn-primary" id="detail-edit">${icon('edit')}Edit</button>
      </div>
    `;
    detail.open();
  };

  detail.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!viewing) return;
    const servings = Number(detail.body.querySelector<HTMLInputElement>('#to-servings')?.value) || viewing.servings;
    try {
      const result = await api.dishToGroceries(viewing.id, servings);
      const parts = [result.added ? `${result.added} added` : '', result.merged ? `${result.merged} already on the list` : ''].filter(Boolean);
      showToast(parts.length ? `${viewing.name}: ${parts.join(', ')}` : 'Nothing to add', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add ingredients', 'error');
    }
  });

  detail.body.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement;
    if (!viewing) return;
    if (target.closest('#detail-edit')) {
      const dish = viewing;
      detail.close();
      openEditor(dish);
    } else if (target.closest('#detail-delete')) {
      if (!confirm(`Delete "${viewing.name}"? Meals you planned with it keep their name.`)) return;
      try {
        await api.deleteDish(viewing.id);
        detail.close();
        showToast('Dish deleted', 'success');
        if (alive()) await load();
      } catch {
        showToast('Failed to delete dish', 'error');
      }
    }
  });

  // ── Editor dialog ──────────────────────────────────────────────────────────
  const editor = createViewModal({
    title: 'Add dish',
    form: true,
    wide: true,
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="dish-name">Name</label>
        <input type="text" id="dish-name" class="form-input" maxlength="150" placeholder="e.g. Chicken adobo" required />
      </div>
      <div class="form-group">
        <span class="form-label">How do you have it?</span>
        <div class="segmented" role="radiogroup" aria-label="Kind">
          <label class="segment"><input type="radio" name="dish-kind" value="cook" checked><span>I cook it</span></label>
          <label class="segment"><input type="radio" name="dish-kind" value="order"><span>I order it</span></label>
        </div>
      </div>
      <div class="form-group">
        <span class="form-label">Good for</span>
        <div class="chips" id="dish-meal-types">
          ${SLOTS.map((s) => `<label class="chip"><input type="checkbox" value="${s.key}" class="visually-hidden" /><span>${s.label}</span></label>`).join('')}
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" for="dish-servings">Servings</label>
          <input type="number" id="dish-servings" class="form-input" min="1" max="100" step="1" value="2" inputmode="numeric" />
        </div>
        <div class="form-group">
          <label class="form-label" for="dish-prep">Prep time (minutes)</label>
          <input type="number" id="dish-prep" class="form-input" min="0" max="1440" step="1" inputmode="numeric" />
        </div>
      </div>
      <div class="form-group" id="ingredients-group">
        <span class="form-label">Ingredients</span>
        <div id="ingredient-rows" class="ingredient-rows"></div>
        <button type="button" class="btn btn-secondary btn-sm" id="add-ingredient" style="align-self: flex-start;">${icon('add', 14)}Add ingredient</button>
      </div>
      <div class="form-group">
        <label class="form-label" for="dish-instructions">How to make it (optional)</label>
        <textarea id="dish-instructions" class="form-input" rows="4" maxlength="5000"></textarea>
      </div>
      <label class="check-line"><input type="checkbox" id="dish-favorite" /> Mark as a favorite</label>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary" id="dish-save">Add dish</button>
      </div>
    `,
  });
  let editingId: number | null = null;
  const ed = <T extends HTMLElement>(selector: string) => editor.body.querySelector<T>(selector)!;
  const rowsBox = ed<HTMLElement>('#ingredient-rows');

  const ingredientRow = (ingredient?: Partial<Ingredient>) => {
    const row = document.createElement('div');
    row.className = 'ingredient-row';
    row.innerHTML = `
      <input type="number" class="form-input ing-qty" placeholder="Qty" aria-label="Quantity" min="0.01" step="any" inputmode="decimal" />
      <input type="text" class="form-input ing-unit" placeholder="Unit" aria-label="Unit" list="dish-unit-options" maxlength="30" />
      <input type="text" class="form-input ing-name" placeholder="Ingredient" aria-label="Ingredient name" maxlength="150" />
      <button type="button" class="icon-btn danger" data-remove-ingredient aria-label="Remove ingredient">${icon('close', 16)}</button>
    `;
    row.querySelector<HTMLInputElement>('.ing-qty')!.value = ingredient?.quantity != null ? String(ingredient.quantity) : '';
    row.querySelector<HTMLInputElement>('.ing-unit')!.value = ingredient?.unit ?? '';
    row.querySelector<HTMLInputElement>('.ing-name')!.value = ingredient?.name ?? '';
    rowsBox.appendChild(row);
    return row;
  };
  rowsBox.insertAdjacentHTML('afterend', `<datalist id="dish-unit-options">${UNITS.map((u) => `<option value="${escapeHtml(u)}"></option>`).join('')}</datalist>`);

  ed<HTMLElement>('#add-ingredient').addEventListener('click', () => ingredientRow().querySelector<HTMLInputElement>('.ing-qty')!.focus());
  rowsBox.addEventListener('click', (e) => {
    (e.target as HTMLElement).closest('[data-remove-ingredient]')?.closest('.ingredient-row')?.remove();
  });
  // Enter inside the ingredient list moves on instead of saving the dish:
  // quantity → unit → name → the next row, adding a row after the last one.
  rowsBox.addEventListener('keydown', (e) => {
    const target = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || target.tagName !== 'INPUT') return;
    e.preventDefault();
    const row = target.closest<HTMLElement>('.ingredient-row');
    if (!row) return;
    if (target.classList.contains('ing-qty')) {
      row.querySelector<HTMLInputElement>('.ing-unit')!.focus();
    } else if (target.classList.contains('ing-unit')) {
      row.querySelector<HTMLInputElement>('.ing-name')!.focus();
    } else if (target.value.trim()) {
      const next = row.nextElementSibling ?? ingredientRow();
      next.querySelector<HTMLInputElement>('.ing-qty')!.focus();
    }
  });
  editor.body.querySelectorAll<HTMLInputElement>('#dish-meal-types input').forEach((box) => {
    box.addEventListener('change', () => box.closest('.chip')?.classList.toggle('active', box.checked));
  });

  const openEditor = (dish?: Dish) => {
    editingId = dish?.id ?? null;
    editor.setTitle(dish ? 'Edit dish' : 'Add dish');
    ed<HTMLElement>('#dish-save').textContent = dish ? 'Save changes' : 'Add dish';
    ed<HTMLInputElement>('#dish-name').value = dish?.name ?? '';
    editor.body.querySelectorAll<HTMLInputElement>('input[name="dish-kind"]').forEach((radio) => {
      radio.checked = radio.value === (dish?.kind ?? 'cook');
    });
    editor.body.querySelectorAll<HTMLInputElement>('#dish-meal-types input').forEach((box) => {
      box.checked = dish?.meal_types.includes(box.value as MealSlot) ?? false;
      box.closest('.chip')?.classList.toggle('active', box.checked);
    });
    ed<HTMLInputElement>('#dish-servings').value = String(dish?.servings ?? 2);
    ed<HTMLInputElement>('#dish-prep').value = dish?.prep_minutes != null ? String(dish.prep_minutes) : '';
    ed<HTMLTextAreaElement>('#dish-instructions').value = dish?.instructions ?? '';
    ed<HTMLInputElement>('#dish-favorite').checked = dish?.is_favorite ?? false;
    rowsBox.innerHTML = '';
    (dish?.ingredients.length ? dish.ingredients : [{}]).forEach((i) => ingredientRow(i));
    editor.open();
    ed<HTMLInputElement>('#dish-name').focus();
  };

  editor.body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ingredients = [...rowsBox.querySelectorAll<HTMLElement>('.ingredient-row')]
      .map((row) => {
        const qty = row.querySelector<HTMLInputElement>('.ing-qty')!.value;
        return {
          name: row.querySelector<HTMLInputElement>('.ing-name')!.value.trim(),
          quantity: qty === '' ? null : Number(qty),
          unit: row.querySelector<HTMLInputElement>('.ing-unit')!.value.trim() || null,
        };
      })
      .filter((i) => i.name);
    const prep = ed<HTMLInputElement>('#dish-prep').value;
    const data = {
      name: ed<HTMLInputElement>('#dish-name').value.trim(),
      kind: (editor.body.querySelector<HTMLInputElement>('input[name="dish-kind"]:checked')?.value ?? 'cook') as DishKind,
      meal_types: [...editor.body.querySelectorAll<HTMLInputElement>('#dish-meal-types input:checked')].map((box) => box.value as MealSlot),
      servings: Number(ed<HTMLInputElement>('#dish-servings').value) || 1,
      prep_minutes: prep === '' ? null : Number(prep),
      instructions: ed<HTMLTextAreaElement>('#dish-instructions').value.trim() || null,
      is_favorite: ed<HTMLInputElement>('#dish-favorite').checked,
      ingredients,
    };
    try {
      if (editingId !== null) await api.updateDish(editingId, data);
      else await api.createDish(data);
      editor.close();
      showToast(editingId !== null ? 'Dish updated' : 'Dish added', 'success');
      if (alive()) await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save dish', 'error');
    }
  });

  // ── List ───────────────────────────────────────────────────────────────────
  const matches = (dish: Dish) => {
    if (favoritesOnly && !dish.is_favorite) return false;
    if (mealFilter && !dish.meal_types.includes(mealFilter as MealSlot)) return false;
    if (!search) return true;
    return dish.name.toLowerCase().includes(search) || dish.ingredients.some((i) => i.name.toLowerCase().includes(search));
  };

  const render = () => {
    if (!alive()) return;
    const shown = dishes.filter(matches);
    const grid = root.querySelector('#dish-grid')!;
    if (dishes.length === 0) {
      grid.innerHTML = '<div class="empty-state">Your cookbook is empty. Add the dishes you make, with their ingredients, so you can find them again.</div>';
      return;
    }
    if (shown.length === 0) {
      grid.innerHTML = '<div class="empty-state">No dishes match.</div>';
      return;
    }
    grid.innerHTML = shown.map((dish) => `
      <article class="dish-card" data-id="${dish.id}">
        <button type="button" class="dish-open" data-action="open" aria-label="Open ${escapeHtml(dish.name)}">
          <span class="dish-name">${escapeHtml(dish.name)}</span>
          <span class="row-meta">
            <span class="badge ${dish.kind === 'order' ? 'badge-muted' : ''}">${dish.kind === 'order' ? 'Ordered' : 'Cooked'}</span>
            ${dish.meal_types.map((m) => `<span>${escapeHtml(slotLabel(m))}</span>`).join('')}
          </span>
          <span class="row-meta">
            ${dish.prep_minutes != null ? `<span>${dish.prep_minutes} min</span>` : ''}
            <span>${dish.ingredients.length} ${dish.ingredients.length === 1 ? 'ingredient' : 'ingredients'}</span>
          </span>
        </button>
        <button type="button" class="icon-btn star ${dish.is_favorite ? 'on' : ''}" data-action="favorite" aria-pressed="${dish.is_favorite}" aria-label="${dish.is_favorite ? 'Remove' : 'Mark'} ${escapeHtml(dish.name)} as a favorite">${icon('star')}</button>
      </article>`).join('');
  };

  const load = async () => {
    try {
      const list = await api.getDishes();
      if (!alive()) return;
      dishes = list;
      render();
    } catch {
      showToast('Failed to load cookbook', 'error');
    }
  };

  root.querySelector('#dish-grid')!.addEventListener('click', async (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    const card = button?.closest<HTMLElement>('[data-id]');
    const dish = card ? dishes.find((d) => d.id === Number(card.dataset.id)) : undefined;
    if (!button || !dish) return;
    if (button.dataset.action === 'open') {
      openDetail(dish);
    } else {
      try {
        await api.updateDish(dish.id, { is_favorite: !dish.is_favorite });
        await load();
      } catch {
        showToast('Failed to update dish', 'error');
      }
    }
  });

  root.querySelector('#dish-search')!.addEventListener('input', (e) => {
    search = (e.target as HTMLInputElement).value.trim().toLowerCase();
    render();
  });
  root.querySelector('#dish-meal')!.addEventListener('change', (e) => {
    mealFilter = (e.target as HTMLSelectElement).value;
    render();
  });
  root.querySelector('#dish-favorites')!.addEventListener('click', (e) => {
    favoritesOnly = !favoritesOnly;
    const chip = e.currentTarget as HTMLElement;
    chip.classList.toggle('active', favoritesOnly);
    chip.setAttribute('aria-pressed', String(favoritesOnly));
    render();
  });
  root.querySelector('#btn-add-dish')!.addEventListener('click', () => openEditor());

  await load();
};
