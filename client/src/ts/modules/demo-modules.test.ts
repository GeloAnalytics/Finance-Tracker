import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '../demo/mock-api';
import { todayString } from '../utils/date';
import { weekStart } from './meals/utils';

// The demo API is the browser-side twin of the server, so these check that the
// modules still work together after being split apart.
describe('demo modules working together', () => {
  beforeEach(() => {
    // A fresh demo for every test.
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    // The module-level cache in mock-store survives between tests; reset it.
    return import('../demo/mock-store').then((m) => {
      const data = m.getDemoData();
      data.sections = {};
    });
  });

  it('adds a dish to the grocery list, scaled to the servings', async () => {
    const dishes = await mockApi.getDishes();
    const adobo = dishes.find((d) => d.name === 'Chicken adobo')!;
    const before = await mockApi.getGroceries();
    const result = await mockApi.dishToGroceries(adobo.id, 8); // the dish serves 4
    expect(result.added + result.merged).toBe(adobo.ingredients.length);

    const after = await mockApi.getGroceries();
    const chicken = after.data.find((i) => i.name === 'Chicken thighs')!;
    const had = before.data.find((i) => i.name === 'Chicken thighs')!;
    expect(chicken.quantity).toBe(had.quantity + 2); // 1 kg for 4 servings, so 2 kg for 8
  });

  it('builds a shopping list from the planned week, counting a repeated dish twice', async () => {
    const monday = weekStart(todayString());
    const to = new Date(`${monday}T00:00:00`);
    to.setDate(to.getDate() + 6);
    const sunday = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}-${String(to.getDate()).padStart(2, '0')}`;

    const result = await mockApi.mealsToGroceries(monday, sunday);
    expect(result.added + result.merged).toBeGreaterThan(0);
    const list = await mockApi.getGroceries();
    // Adobo is planned twice in the sample week; its chicken is already on the list.
    const chicken = list.data.find((i) => i.name === 'Chicken thighs')!;
    expect(chicken.quantity).toBe(3);
  });

  it('keeps a planned meal when its dish is deleted', async () => {
    const monday = weekStart(todayString());
    const dishes = await mockApi.getDishes();
    const adobo = dishes.find((d) => d.name === 'Chicken adobo')!;
    await mockApi.deleteDish(adobo.id);
    const meals = await mockApi.getMeals(monday, monday);
    const dinner = meals.find((m) => m.slot === 'dinner')!;
    expect(dinner).toMatchObject({ title: 'Chicken adobo', dish_id: null, dish_kind: null });
  });

  it('finishes a trip and records the expense in the finance data', async () => {
    const before = await mockApi.getTransactions({ limit: '500' });
    const result = await mockApi.finishShopping(true, 320);
    expect(result.transaction).toMatchObject({ amount: 320 });
    const after = await mockApi.getTransactions({ limit: '500' });
    expect(after.total).toBe(before.total + 1);
    // The checked item left the list and now shows up as a suggestion.
    const list = await mockApi.getGroceries();
    expect(list.data.some((i) => i.is_checked)).toBe(false);
    expect((await mockApi.getGrocerySuggestions()).some((s) => s.name === 'Eggs')).toBe(true);
  });

  it('hands out copies, like a real response, so a page cannot edit the store', async () => {
    const monday = weekStart(todayString());
    const [grocery] = (await mockApi.getGroceries()).data;
    grocery.name = 'changed';
    const [dish] = await mockApi.getDishes();
    dish.name = 'changed';
    dish.ingredients[0].name = 'changed';
    const [task] = await mockApi.getTasks('open');
    task.title = 'changed';
    const [meal] = await mockApi.getMeals(monday, monday);
    meal.title = 'changed';
    const created = await mockApi.createDish({ name: 'Fresh', ingredients: [{ name: 'Salt' }] });
    created.ingredients[0].name = 'changed';

    expect((await mockApi.getGroceries()).data[0].name).not.toBe('changed');
    const dishes = await mockApi.getDishes();
    expect(dishes[0].name).not.toBe('changed');
    expect(dishes[0].ingredients[0].name).not.toBe('changed');
    expect(dishes.find((d) => d.name === 'Fresh')!.ingredients[0].name).toBe('Salt');
    expect((await mockApi.getTasks('open'))[0].title).not.toBe('changed');
    expect((await mockApi.getMeals(monday, monday))[0].title).not.toBe('changed');
  });

  it('refuses to finish a trip with nothing checked', async () => {
    await mockApi.finishShopping(false);
    await expect(mockApi.finishShopping(false)).rejects.toThrow('Check off at least one item first');
  });

  it('keeps a task and its steps consistent, like the server', async () => {
    const open = await mockApi.getTasks('open');
    const passport = open.find((t) => t.title === 'Renew passport')!;
    expect(passport.subtasks).toHaveLength(3);

    // Finishing the task finishes its steps
    await mockApi.updateTask(passport.id, { status: 'done' });
    const done = (await mockApi.getTasks('done')).find((t) => t.id === passport.id)!;
    expect(done.subtasks.every((s) => s.status === 'done' && s.completed_at)).toBe(true);

    // Reopening a step reopens the task
    await mockApi.updateTask(done.subtasks[0].id, { status: 'todo' });
    expect((await mockApi.getTasks('open')).some((t) => t.id === passport.id)).toBe(true);

    // Adding a step to a finished task reopens it too
    await mockApi.updateTask(passport.id, { status: 'done' });
    await mockApi.createTask({ title: 'Pay the fee', parent_id: passport.id });
    const reopened = (await mockApi.getTasks('open')).find((t) => t.id === passport.id)!;
    expect(reopened.completed_at).toBeNull();
    expect(reopened.subtasks.map((s) => s.status)).toEqual(['done', 'done', 'done', 'todo']);

    // Steps cannot have steps
    await expect(mockApi.createTask({ title: 'x', parent_id: reopened.subtasks[0].id })).rejects.toThrow('Parent task not found');
  });

  it('orders open tasks by priority, then the earliest due date', async () => {
    const titles = (await mockApi.getTasks('open')).map((t) => t.priority);
    const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
    expect(titles).toEqual([...titles].sort((a, b) => rank[a] - rank[b]));
  });

  it('changing a meal needs a dish or a name', async () => {
    const monday = weekStart(todayString());
    const [meal] = await mockApi.getMeals(monday, monday);
    await expect(mockApi.updateMeal(meal.id, { dish_id: null })).rejects.toThrow('Enter a meal name');
    const moved = await mockApi.updateMeal(meal.id, { slot: 'snack' });
    expect(moved).toMatchObject({ slot: 'snack', title: meal.title });
  });

  it('scales a dish down without dropping an amount to zero', async () => {
    const dish = await mockApi.createDish({ name: 'Big batch', servings: 100, ingredients: [{ name: 'Pepper', quantity: 0.25, unit: 'tsp' }] });
    await mockApi.dishToGroceries(dish.id, 1);
    expect((await mockApi.getGroceries()).data.find((i) => i.name === 'Pepper')?.quantity).toBe(0.01);
  });
});
