// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../main.js', () => ({ showToast: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

import { showToast } from '../../main.js';
import { mockApi } from '../../demo/mock-api';
import { getDemoData } from '../../demo/mock-store';
import { $, $$, fill, openDialog, setupDemoPage, submit, text, until } from '../../test/dom';
import { renderGroceries } from './view';

const toast = vi.mocked(showToast);
const row = (name: string) => {
  const found = $$('#grocery-list [data-id]').find((r) => text($('.row-title', r)).startsWith(name));
  if (!found) throw new Error(`No row for ${name}`);
  return found;
};
const headings = () => $$('#grocery-list .day-heading').map(text);
const listed = () => $$('#grocery-list .row-title').map(text);

beforeEach(async () => {
  setupDemoPage();
  toast.mockClear();
  await renderGroceries();
  await until(() => expect(listed().length).toBeGreaterThan(0));
});

describe('groceries page', () => {
  it('groups the open list by aisle and puts checked items in the cart', () => {
    expect(headings()).toEqual(['Produce', 'Meat & seafood', 'Dairy & eggs', 'Pantry', 'Household', 'In the cart · 1']);
    expect(text(row('Eggs'))).toContain('1 dozen');
    expect(row('Eggs').classList.contains('done')).toBe(true);
    expect(text($('#stat-remaining'))).toBe('5');
    expect(text($('#stat-estimate'))).toBe('₱1,025.00');
    expect(text($('#stat-cart'))).toBe('₱120.00');
    expect($<HTMLButtonElement>('#btn-finish').disabled).toBe(false);
  });

  it('adds an item from the quick-add bar, guessing its aisle, and clears the bar', async () => {
    fill($('#add-name'), 'Garlic');
    fill($('#add-qty'), '3');
    fill($('#add-unit'), 'head');
    fill($('#add-price'), '45');
    submit($('#grocery-add'));
    await until(() => expect(listed()).toContain('Garlic 3 head'));
    const produce = $$('#grocery-list > *');
    const at = produce.findIndex((el) => text(el) === 'Produce');
    expect(text(produce[at + 2])).toContain('Garlic');
    expect($<HTMLInputElement>('#add-name').value).toBe('');
    expect($<HTMLInputElement>('#add-qty').value).toBe('1');
    expect(text($('#stat-estimate'))).toBe('₱1,070.00');
  });

  it('checks an item off at once and saves it', async () => {
    $('[data-action="toggle"]', row('Bananas')).click();
    expect(headings().at(-1)).toBe('In the cart · 2');
    expect(text($('#stat-remaining'))).toBe('4');
    await until(async () => {
      const saved = (await mockApi.getGroceries()).data.find((i) => i.name === 'Bananas');
      expect(saved?.is_checked).toBe(true);
    });
  });

  it('puts a checked item back when saving fails', async () => {
    vi.spyOn(mockApi, 'updateGrocery').mockRejectedValueOnce(new Error('offline'));
    $('[data-action="toggle"]', row('Bananas')).click();
    await until(() => expect(toast).toHaveBeenCalledWith('Failed to update item', 'error'));
    await until(() => expect(row('Bananas').classList.contains('done')).toBe(false));
  });

  it('edits an item in the dialog', async () => {
    $('[data-action="edit"]', row('Jasmine rice')).click();
    const dialog = openDialog();
    expect($<HTMLInputElement>('#edit-name', dialog).value).toBe('Jasmine rice');
    expect($<HTMLSelectElement>('#edit-aisle', dialog).value).toBe('pantry');
    fill($('#edit-name', dialog), 'Brown rice');
    fill($('#edit-note', dialog), 'the 5 kg bag');
    submit($('form', dialog));
    await until(() => expect(listed()).toContain('Brown rice 5 kg'));
    expect(text(row('Brown rice'))).toContain('the 5 kg bag');
    expect(dialog.classList.contains('hidden')).toBe(true);
  });

  it('deletes an item', async () => {
    $('[data-action="delete"]', row('Dishwashing liquid')).click();
    await until(() => expect(listed().some((n) => n.startsWith('Dishwashing'))).toBe(false));
    expect(headings()).not.toContain('Household');
  });

  it('finishes a trip, records the expense and offers the items again', async () => {
    const before = getDemoData().transactions.length;
    $('#btn-finish').click();
    const dialog = openDialog();
    expect($<HTMLInputElement>('#finish-amount', dialog).value).toBe('120');
    fill($('#finish-amount', dialog), '130.50');
    submit($('form', dialog));
    await until(() => expect(toast).toHaveBeenCalledWith('Trip finished. ₱130.50 recorded in Groceries.', 'success'));
    const recorded = getDemoData().transactions.at(-1)!;
    expect(getDemoData().transactions.length).toBe(before + 1);
    expect(recorded).toMatchObject({ amount: 130.5, type: 'expense', description: 'Groceries (1 items)' });
    await until(() => expect(headings().some((h) => h.startsWith('In the cart'))).toBe(false));
    expect($<HTMLButtonElement>('#btn-finish').disabled).toBe(true);
    expect($$('#suggestions [data-suggestion]').map(text)).toContain('Eggs');
  });

  it('finishes without recording even when the amount box holds a bad value', async () => {
    const before = getDemoData().transactions.length;
    $('#btn-finish').click();
    const dialog = openDialog();
    fill($('#finish-amount', dialog), '-5');
    const finish = vi.spyOn(mockApi, 'finishShopping');
    $('[data-finish="skip"]', dialog).click();
    await until(() => expect(toast).toHaveBeenCalledWith('Trip finished', 'success'));
    expect(finish).toHaveBeenCalledWith(false, null);
    expect(getDemoData().transactions.length).toBe(before);
  });

  it('adds a past item back with one tap', async () => {
    const chip = $$('#suggestions [data-suggestion]').find((c) => text(c) === 'Pandesal')!;
    chip.click();
    await until(() => expect(listed()).toContain('Pandesal 10 pcs'));
    expect(headings()).toContain('Bakery');
    await until(() => expect($$('#suggestions [data-suggestion]').map(text)).not.toContain('Pandesal'));
  });

  it('still shows the list when the suggestions fail to load', async () => {
    vi.spyOn(mockApi, 'getGrocerySuggestions').mockRejectedValueOnce(new Error('offline'));
    await renderGroceries();
    await until(() => expect(listed()).toContain('Bananas 6 pcs'));
    expect($('#suggestions').classList.contains('hidden')).toBe(true);
    expect(toast).not.toHaveBeenCalledWith('Failed to load groceries', 'error');
  });

  it('shows names as text, never as markup', async () => {
    fill($('#add-name'), '<img src=x onerror="window.__pwned=1">');
    submit($('#grocery-add'));
    await until(() => expect(listed().some((n) => n.includes('<img'))).toBe(true));
    expect($$('#grocery-list img')).toHaveLength(0);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('closes a dialog with Escape and does not pile up dialogs on revisits', async () => {
    $('[data-action="edit"]', row('Bananas')).click();
    const dialog = openDialog();
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(dialog.classList.contains('hidden')).toBe(true);
    const count = $$('.view-modal').length;
    await renderGroceries();
    expect($$('.view-modal').length).toBe(count);
  });
});
