// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../main.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../../main.js';
import { mockApi } from '../../demo/mock-api';
import { addDays, todayString } from '../../utils/date';
import { $, $$, fill, openDialog, setupDemoPage, submit, text, until } from '../../test/dom';
import { weekStart } from './utils';
import { renderMeals } from './view';

const toast = vi.mocked(showToast);
const monday = weekStart(todayString());
const day = (offset: number) => $(`.meal-day[data-date="${addDays(monday, offset)}"]`);
const slot = (offset: number, name: string) =>
  $$('.meal-slot', day(offset)).find((s) => text($('.meal-slot-name', s)) === name)!;
const entries = (offset: number, name: string) => $$('.meal-title', slot(offset, name)).map(text);
const allEntries = () => $$('#week-grid .meal-entry').length;

beforeEach(async () => {
  setupDemoPage();
  toast.mockClear();
  window.location.hash = '#meals';
  await renderMeals();
  await until(() => expect(allEntries()).toBeGreaterThan(0));
});
afterEach(() => vi.restoreAllMocks());

describe('meal plan page', () => {
  it('shows this week from Monday, with today marked and the planned meals', () => {
    expect($$('.meal-day').map((d) => d.dataset.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
    expect($('.meal-day.today').dataset.date).toBe(todayString());
    expect(entries(0, 'Breakfast')).toEqual(['Oatmeal with banana']);
    expect(entries(0, 'Dinner')).toEqual(['Chicken adobo']);
    expect(entries(1, 'Lunch')).toEqual(['Leftover adobo']);
    expect(entries(2, 'Dinner')).toEqual(['Jollibee Chickenjoy Order']);
    expect(allEntries()).toBe(7);
  });

  it('moves between weeks', async () => {
    const thisWeek = text($('#week-label'));
    $('#week-next').click();
    await until(() => expect(day(7)).toBeTruthy());
    expect(text($('#week-label'))).not.toBe(thisWeek);
    expect(allEntries()).toBe(0);
    $('#week-today').click();
    await until(() => expect(allEntries()).toBe(7));
    expect(text($('#week-label'))).toBe(thisWeek);
  });

  it('ignores a slow answer for a week the user has already left', async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const getMeals = mockApi.getMeals;
    vi.spyOn(mockApi, 'getMeals').mockImplementationOnce(async (from, to) => {
      await slow;
      return getMeals(from, to);
    });
    $('#week-prev').click(); // slow
    $('#week-today').click(); // fast
    await until(() => expect(allEntries()).toBe(7));
    release();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect($('.meal-day').dataset.date).toBe(monday);
    expect(allEntries()).toBe(7);
  });

  it('plans a dish from the cookbook, offering dishes that suit the meal first', async () => {
    $('[data-add="lunch"]', day(2)).click();
    const dialog = openDialog();
    expect(text($('.modal-title', dialog))).toMatch(/^Lunch · Wed/);
    await until(() => expect($$('.pick-item', dialog).length).toBe(4));
    const picks = $$('.pick-item', dialog).map((p) => text($('.pick-name', p)));
    expect(picks.slice(0, 2)).toEqual(['Chicken adobo', 'Tortang talong']);
    expect(text($$('.pick-item', dialog)[0])).toContain('Fits this meal');

    fill($('#pick-search', dialog), 'oat');
    expect($$('.pick-item', dialog).map((p) => text($('.pick-name', p)))).toEqual(['Oatmeal with banana']);
    $('.pick-item', dialog).click();
    await until(() => expect(entries(2, 'Lunch')).toEqual(['Oatmeal with banana']));
    expect(dialog.classList.contains('hidden')).toBe(true);
  });

  it('plans something that is not in the cookbook', async () => {
    $('[data-add="snack"]', day(4)).click();
    const dialog = openDialog();
    fill($('#pick-title', dialog), 'Pizza night');
    submit($('#pick-custom', dialog));
    await until(() => expect(entries(4, 'Snack')).toEqual(['Pizza night']));
  });

  it('removes a planned meal', async () => {
    $('[data-remove]', slot(1, 'Lunch')).click();
    await until(() => expect(entries(1, 'Lunch')).toEqual([]));
    expect(allEntries()).toBe(6);
  });

  it('builds the week’s shopping list and opens the grocery list', async () => {
    $('#btn-shopping').click();
    const dialog = openDialog();
    expect($<HTMLInputElement>('#shop-to', dialog).value).toBe(addDays(monday, 6));
    fill($('#shop-from', dialog), monday);
    submit($('form', dialog));
    // Oatmeal, adobo (twice), tortang talong: 11 distinct ingredients, of which
    // bananas (pcs) and chicken thighs (kg) are already on the list.
    await until(() => expect(toast).toHaveBeenCalledWith('Grocery list: 9 added, 2 topped up', 'success'));
    expect(window.location.hash).toBe('#groceries');
    const chicken = (await mockApi.getGroceries()).data.find((i) => i.name === 'Chicken thighs');
    expect(chicken?.quantity).toBe(3);
  });

  it('says so when the chosen days have nothing to buy', async () => {
    $('#btn-shopping').click();
    const dialog = openDialog();
    fill($('#shop-from', dialog), addDays(monday, 2));
    fill($('#shop-to', dialog), addDays(monday, 2));
    submit($('form', dialog));
    await until(() => expect(toast).toHaveBeenCalledWith('No planned dishes in those days have ingredients', 'info'));
    expect(window.location.hash).toBe('#meals');
  });
});
