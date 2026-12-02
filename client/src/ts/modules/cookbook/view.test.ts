// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../../main.js';
import { mockApi } from '../../demo/mock-api';
import { $, $$, fill, openDialog, pressKey, setupDemoPage, submit, text, until } from '../../test/dom';
import { renderCookbook } from './view';

const toast = vi.mocked(showToast);
const names = () => $$('#dish-grid .dish-name').map(text);
const card = (name: string) => {
  const found = $$('#dish-grid .dish-card').find((c) => text($('.dish-name', c)) === name);
  if (!found) throw new Error(`No dish ${name}`);
  return found;
};

beforeEach(async () => {
  setupDemoPage();
  toast.mockClear();
  await renderCookbook();
  await until(() => expect(names().length).toBeGreaterThan(0));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('cookbook page', () => {
  it('lists favorites first, then by name, with what each dish is', () => {
    expect(names()).toEqual(['Chicken adobo', 'Jollibee Chickenjoy', 'Oatmeal with banana', 'Tortang talong']);
    expect(text(card('Chicken adobo'))).toContain('Cooked');
    expect(text(card('Chicken adobo'))).toContain('45 min');
    expect(text(card('Chicken adobo'))).toContain('5 ingredients');
    expect(text(card('Jollibee Chickenjoy'))).toContain('Ordered');
    expect($('.star', card('Chicken adobo')).classList.contains('on')).toBe(true);
  });

  it('searches names and ingredients, and filters by meal and favorites', () => {
    fill($('#dish-search'), 'SOY');
    expect(names()).toEqual(['Chicken adobo']);
    fill($('#dish-search'), 'banana');
    expect(names()).toEqual(['Oatmeal with banana']);
    fill($('#dish-search'), 'xyz');
    expect(text($('#dish-grid'))).toBe('No dishes match.');
    fill($('#dish-search'), '');
    fill($('#dish-meal'), 'breakfast');
    expect(names()).toEqual(['Oatmeal with banana', 'Tortang talong']);
    fill($('#dish-meal'), '');
    $('#dish-favorites').click();
    expect(names()).toEqual(['Chicken adobo']);
    expect($('#dish-favorites').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a dish and sends its ingredients to the grocery list, scaled', async () => {
    $('[data-action="open"]', card('Chicken adobo')).click();
    const dialog = openDialog();
    expect($$('.ingredient-list li', dialog).map(text)).toEqual([
      '1 kgChicken thighs', '0.5 cupSoy sauce', '0.25 cupVinegar', '1 headGarlic', '3 pcsBay leaves',
    ]);
    expect(text(dialog)).toContain('Marinate the chicken');
    fill($('#to-servings', dialog), '8');
    submit($('#to-groceries', dialog));
    await until(() => expect(toast).toHaveBeenCalledWith('Chicken adobo: 4 added, 1 already on the list', 'success'));
    const list = (await mockApi.getGroceries()).data;
    expect(list.find((i) => i.name === 'Chicken thighs')?.quantity).toBe(3);
    expect(list.find((i) => i.name === 'Bay leaves')?.quantity).toBe(6);
  });

  it('has no grocery button for a dish without ingredients', () => {
    $('[data-action="open"]', card('Jollibee Chickenjoy')).click();
    const dialog = openDialog();
    expect(dialog.querySelector('#to-groceries')).toBeNull();
    expect(text(dialog)).toContain('No ingredients saved');
  });

  it('adds a dish, skipping empty ingredient rows', async () => {
    $('#btn-add-dish').click();
    const dialog = openDialog();
    fill($('#dish-name', dialog), 'Sinigang');
    const lunch = $$<HTMLInputElement>('#dish-meal-types input', dialog).find((b) => b.value === 'lunch')!;
    lunch.click();
    expect(lunch.closest('.chip')!.classList.contains('active')).toBe(true);
    fill($('#dish-servings', dialog), '4');
    const [row] = $$('.ingredient-row', dialog);
    fill($('.ing-qty', row), '1');
    fill($('.ing-unit', row), 'kg');
    fill($('.ing-name', row), 'Pork ribs');
    pressKey($('.ing-name', row), 'Enter');
    expect($$('.ingredient-row', dialog)).toHaveLength(2);
    expect(document.activeElement).toBe($('.ing-qty', $$('.ingredient-row', dialog)[1]));

    submit($('form', dialog));
    await until(() => expect(names()).toContain('Sinigang'));
    const saved = (await mockApi.getDishes()).find((d) => d.name === 'Sinigang')!;
    expect(saved).toMatchObject({ meal_types: ['lunch'], servings: 4, kind: 'cook' });
    expect(saved.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([[1, 'kg', 'Pork ribs']]);
  });

  it('moves through an ingredient row with Enter instead of saving the dish', () => {
    $('#btn-add-dish').click();
    const dialog = openDialog();
    const create = vi.spyOn(mockApi, 'createDish');
    const [row] = $$('.ingredient-row', dialog);
    expect(pressKey($('.ing-qty', row), 'Enter').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe($('.ing-unit', row));
    pressKey($('.ing-unit', row), 'Enter');
    expect(document.activeElement).toBe($('.ing-name', row));
    pressKey($('.ing-name', row), 'Enter'); // empty name: stays put
    expect($$('.ingredient-row', dialog)).toHaveLength(1);
    expect(create).not.toHaveBeenCalled();
    expect(dialog.classList.contains('hidden')).toBe(false);
  });

  it('edits a dish from its page, replacing the ingredients', async () => {
    $('[data-action="open"]', card('Tortang talong')).click();
    $('#detail-edit', openDialog()).click();
    const editor = openDialog();
    expect($<HTMLInputElement>('#dish-name', editor).value).toBe('Tortang talong');
    const rows = $$('.ingredient-row', editor);
    expect(rows.map((r) => $<HTMLInputElement>('.ing-name', r).value)).toEqual(['Eggplant', 'Eggs', 'Cooking oil']);
    $('[data-remove-ingredient]', rows[2]).click();
    fill($('#dish-prep', editor), '');
    submit($('form', editor));
    await until(() => expect(toast).toHaveBeenCalledWith('Dish updated', 'success'));
    const saved = (await mockApi.getDishes()).find((d) => d.name === 'Tortang talong')!;
    expect(saved.ingredients.map((i) => i.name)).toEqual(['Eggplant', 'Eggs']);
    expect(saved.prep_minutes).toBeNull();
  });

  it('deletes a dish after asking', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    $('[data-action="open"]', card('Tortang talong')).click();
    $('#detail-delete', openDialog()).click();
    await until(() => expect(names()).not.toContain('Tortang talong'));
  });

  it('marks a favorite from the card', async () => {
    $('[data-action="favorite"]', card('Tortang talong')).click();
    await until(() => expect(names()[1]).toBe('Tortang talong'));
    expect($('.star', card('Tortang talong')).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows names and ingredients as text, never as markup', async () => {
    await mockApi.createDish({ name: '<script>x</script>', ingredients: [{ name: '<img src=x>' }] });
    await renderCookbook();
    await until(() => expect(names()).toContain('<script>x</script>'));
    $('[data-action="open"]', card('<script>x</script>')).click();
    const dialog = openDialog();
    expect(dialog.querySelectorAll('img, script')).toHaveLength(0);
    expect(text($('.ingredient-list', dialog))).toBe('<img src=x>');
  });
});
