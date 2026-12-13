// The dialog for adding, editing and removing expense categories.
import { api } from '../api.js';
import { showToast } from '../main.js';
import { escapeHtml } from './sanitize.js';
import { icon } from '../icons.js';
import { createViewModal } from './view-modal.js';
import type { BudgetGroupKey, Category } from '../types.js';

const GROUPS: Record<BudgetGroupKey, string> = {
  needs: 'Needs',
  wants: 'Wants',
  tithes: 'Tithes',
  savings: 'Savings',
  debt_payments: 'Debt payments',
};

/** A button for under a category dropdown; `wireCategoryShortcut` makes it work. */
export const categoryShortcut = () =>
  `<button type="button" class="btn btn-ghost btn-sm category-shortcut" data-manage-categories>${icon('tags', 16)}Add or edit categories</button>`;

/**
 * Opens the manager from inside a form. `refill` reloads the dropdown's options;
 * a newly added category is then chosen, otherwise the choice is kept.
 */
export function wireCategoryShortcut(select: HTMLSelectElement, refill: () => Promise<void>): void {
  select.parentElement!.querySelector('[data-manage-categories]')!.addEventListener('click', () => {
    openCategoryManager(async () => {
      const chosen = select.value;
      const before = new Set([...select.options].map(o => o.value));
      await refill();
      const values = [...select.options].map(o => o.value);
      select.value = values.find(v => !before.has(v)) ?? (values.includes(chosen) ? chosen : '');
    });
  });
}

/** Opens the dialog. `onChange` runs after every saved change. */
export function openCategoryManager(onChange: () => void): void {
  document.getElementById('category-manager')?.remove();
  const modal = createViewModal({ title: 'Expense categories', bodyHtml: '' });
  modal.overlay.id = 'category-manager';
  const { body } = modal;
  let categories: Category[] = [];

  const load = async () => {
    try {
      categories = (await api.getCategories()).filter(c => c.type !== 'income');
      showList();
    } catch {
      body.innerHTML = '<div class="empty-state">Could not load your categories.</div>';
    }
  };

  const changed = async (message: string) => {
    showToast(message, 'success');
    onChange();
    await load();
  };

  const showList = () => {
    modal.setTitle('Expense categories');
    body.innerHTML = `
      <button type="button" class="btn btn-primary" data-new>${icon('add')}Add category</button>
      <div class="rows">
        ${categories.map(c => `
          <div class="row has-actions">
            <span class="tile">${escapeHtml(c.icon || '•')}</span>
            <div>
              <div class="row-title">${escapeHtml(c.name)}</div>
              <div class="row-meta"><span>${c.budget_group ? GROUPS[c.budget_group] : 'No budget group'}</span></div>
            </div>
            <div class="row-end">
              <button type="button" class="icon-btn" data-edit="${c.id}" aria-label="Edit ${escapeHtml(c.name)}" title="Edit">${icon('edit')}</button>
              <button type="button" class="icon-btn danger" data-remove="${c.id}" aria-label="Delete ${escapeHtml(c.name)}" title="Delete">${icon('trash')}</button>
            </div>
          </div>`).join('') || '<div class="empty-state">No expense categories.</div>'}
      </div>
    `;
  };

  const showForm = (category?: Category) => {
    modal.setTitle(category ? 'Edit category' : 'Add category');
    body.innerHTML = `
      <form class="form" data-form>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="category-name">Name</label>
            <input type="text" class="form-input" id="category-name" maxlength="50" required value="${escapeHtml(category?.name ?? '')}">
          </div>
          <div class="form-group">
            <label class="form-label" for="category-icon">Icon (emoji)</label>
            <input type="text" class="form-input" id="category-icon" maxlength="4" placeholder="🏷️" value="${escapeHtml(category?.icon ?? '')}">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="category-group">Budget group</label>
          <select class="form-select" id="category-group">
            ${category && !category.budget_group ? '<option value="" selected>No budget group</option>' : ''}
            ${Object.entries(GROUPS).map(([key, label]) =>
              `<option value="${key}" ${key === (category ? category.budget_group : 'needs') ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <span class="form-hint">Money filed under Savings counts as saved, not spent.</span>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost" data-back>Back</button>
          <button type="submit" class="btn btn-primary">Save category</button>
        </div>
      </form>
    `;
    const name = body.querySelector<HTMLInputElement>('#category-name')!;
    name.focus();

    body.querySelector('form')!.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = {
        name: name.value.trim(),
        icon: body.querySelector<HTMLInputElement>('#category-icon')!.value.trim(),
        // Left out when there is none, so saving does not assign one.
        budget_group: (body.querySelector<HTMLSelectElement>('#category-group')!.value || undefined) as BudgetGroupKey,
      };
      if (!data.name) { showToast('Enter a name', 'error'); return; }
      const save = body.querySelector<HTMLButtonElement>('[type="submit"]')!;
      save.disabled = true;
      try {
        if (category) await api.updateCategory(category.id, data);
        else await api.createCategory(data);
        await changed('Category saved');
      } catch (err: any) {
        showToast(err.message || 'Failed to save category', 'error');
        save.disabled = false;
      }
    });
  };

  const showDelete = (category: Category) => {
    const used = category.use_count ?? 0;
    modal.setTitle('Delete category');
    body.innerHTML = `
      <p>Delete <strong>${escapeHtml(category.name)}</strong>? Its budget limits are removed too.</p>
      ${category.type === 'both' ? '<p class="form-hint">It is also an income category and will be removed there as well.</p>' : ''}
      ${used ? `
        <div class="form-group">
          <label class="form-label" for="category-move">Move its ${used} record${used === 1 ? '' : 's'} to</label>
          <select class="form-select" id="category-move">
            <option value="">Uncategorized</option>
            ${categories.filter(c => c.id !== category.id).map(c =>
              `<option value="${c.id}">${escapeHtml(c.icon ?? '')} ${escapeHtml(c.name)}</option>`).join('')}
          </select>
          ${category.budget_group === 'savings' ? '<span class="form-hint">Records moved out of a Savings category count as spending.</span>' : ''}
        </div>` : ''}
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-back>Back</button>
        <button type="button" class="btn btn-primary" data-confirm="${category.id}">Delete category</button>
      </div>
    `;
  };

  body.addEventListener('click', async (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    const find = (id?: string) => categories.find(c => c.id === Number(id));
    const { edit, remove, confirm: confirmed } = button.dataset;
    if ('new' in button.dataset) showForm();
    else if ('back' in button.dataset) showList();
    else if (edit) showForm(find(edit));
    else if (remove) showDelete(find(remove)!);
    else if (confirmed) {
      const moveTo = Number(body.querySelector<HTMLSelectElement>('#category-move')?.value) || undefined;
      button.disabled = true;
      try {
        await api.deleteCategory(Number(confirmed), moveTo);
        await changed('Category deleted');
      } catch (err: any) {
        showToast(err.message || 'Failed to delete category', 'error');
        button.disabled = false;
      }
    }
  });

  body.innerHTML = '<div class="empty-state">Loading…</div>';
  modal.open();
  void load();
}
