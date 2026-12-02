// OneHarbor — Demo Mode API for groceries, tasks, cookbook and meals.
//
// Same surface as the live calls in ../api.ts, reading and writing the
// in-browser store. It follows server/src/controllers/{groceries,tasks,dishes,meals}.ts.

import { getDemoData, saveDemoData } from './mock-store.js';
import { createHomeSeed, type HomeDemoData } from './mock-home-data.js';
import { todayString } from '../utils/date.js';
import { guessAisle, mergeIntoList } from '../utils/grocery.js';
import type {
  CreateDishDTO,
  CreateGroceryDTO,
  CreateMealDTO,
  CreateTaskDTO,
  Dish,
  FinishShoppingResult,
  GroceryItem,
  GroceryMergeResult,
  GroceryResponse,
  GrocerySuggestion,
  MealEntry,
  Task,
  UpdateDishDTO,
  UpdateGroceryDTO,
  UpdateMealDTO,
  UpdateTaskDTO,
} from '../types-home.js';

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

function home(): HomeDemoData {
  const data = getDemoData();
  if (!data.home) {
    data.home = createHomeSeed();
    saveDemoData();
  }
  return data.home;
}

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
const SLOT_RANK = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 } as const;

// ── Groceries ───────────────────────────────────────────────────────────────

const getGroceries = async (): Promise<GroceryResponse> => {
  await delay();
  const items = home().groceries;
  const sum = (rows: GroceryItem[]) => rows.reduce((total, item) => total + item.price, 0);
  return {
    data: [...items].sort((a, b) => Number(a.is_checked) - Number(b.is_checked) || a.id - b.id),
    estimated_total: sum(items),
    checked_total: sum(items.filter((item) => item.is_checked)),
    remaining_count: items.filter((item) => !item.is_checked).length,
  };
};

const getGrocerySuggestions = async (): Promise<GrocerySuggestion[]> => {
  await delay();
  const { groceries, groceryHistory } = home();
  const onList = new Set(groceries.map((item) => item.name.toLowerCase()));
  const seen = new Set<string>();
  return [...groceryHistory]
    .sort((a, b) => b.archived_at.localeCompare(a.archived_at))
    .filter((item) => {
      const key = item.name.toLowerCase();
      if (onList.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20)
    .map(({ name, quantity, unit, price, aisle }) => ({ name, quantity, unit, price, aisle }));
};

const createGrocery = async (data: CreateGroceryDTO): Promise<GroceryItem> => {
  await delay();
  const store = home();
  const item: GroceryItem = {
    id: store.nextIds.grocery++,
    name: data.name.trim(),
    quantity: data.quantity ?? 1,
    unit: data.unit?.trim() || null,
    price: data.price ?? 0,
    aisle: data.aisle ?? guessAisle(data.name),
    is_checked: false,
    note: data.note?.trim() || null,
    created_at: new Date().toISOString(),
  };
  store.groceries.push(item);
  saveDemoData();
  return item;
};

const updateGrocery = async (id: number, data: UpdateGroceryDTO): Promise<GroceryItem> => {
  await delay();
  const item = home().groceries.find((row) => row.id === id);
  if (!item) throw new Error('Item not found');
  Object.assign(item, data, {
    ...(data.unit !== undefined && { unit: data.unit?.trim() || null }),
    ...(data.note !== undefined && { note: data.note?.trim() || null }),
  });
  saveDemoData();
  return { ...item };
};

const deleteGrocery = async (id: number): Promise<{ message: string; id: number }> => {
  await delay();
  const store = home();
  store.groceries = store.groceries.filter((row) => row.id !== id);
  saveDemoData();
  return { message: 'Item deleted', id };
};

const finishShopping = async (logExpense: boolean, amount?: number | null): Promise<FinishShoppingResult> => {
  await delay();
  const store = home();
  const checked = store.groceries.filter((item) => item.is_checked);
  if (checked.length === 0) throw new Error('Check off at least one item first');

  const archivedAt = todayString();
  store.groceryHistory.push(...checked.map((item) => ({ ...item, archived_at: archivedAt })));
  store.groceries = store.groceries.filter((item) => !item.is_checked);

  let transaction: FinishShoppingResult['transaction'] = null;
  const spent = amount ?? checked.reduce((total, item) => total + item.price, 0);
  if (logExpense && spent > 0) {
    const demo = getDemoData();
    const raw = {
      id: demo.nextIds.transaction++,
      type: 'expense' as const,
      amount: spent,
      category_id: demo.categories.find((c) => c.name === 'Groceries')?.id ?? null,
      description: `Groceries (${checked.length} items)`,
      date: todayString(),
      created_at: new Date().toISOString(),
    };
    demo.transactions.push(raw);
    transaction = { id: raw.id, amount: raw.amount };
  }
  saveDemoData();
  return { archived: checked.length, transaction };
};

// ── Tasks ───────────────────────────────────────────────────────────────────

const getTasks = async (scope: 'open' | 'done' = 'open'): Promise<Task[]> => {
  await delay();
  const { tasks } = home();
  const top = tasks.filter((task) => task.parent_id === null && (scope === 'done' ? task.status === 'done' : task.status !== 'done'));
  top.sort(scope === 'done'
    ? (a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')
    : (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31')
      || b.created_at.localeCompare(a.created_at));
  return top.slice(0, scope === 'done' ? 100 : undefined).map((task) => ({
    ...task,
    subtasks: tasks.filter((sub) => sub.parent_id === task.id).sort((a, b) => a.id - b.id).map((sub) => ({ ...sub, subtasks: [] })),
  }));
};

const createTask = async (data: CreateTaskDTO): Promise<Task> => {
  await delay();
  const store = home();
  if (data.parent_id) {
    const parent = store.tasks.find((task) => task.id === data.parent_id && task.parent_id === null);
    if (!parent) throw new Error('Parent task not found');
  }
  const task = {
    id: store.nextIds.task++,
    parent_id: data.parent_id ?? null,
    title: data.title.trim(),
    notes: data.notes?.trim() || null,
    priority: data.priority ?? 'medium',
    status: 'todo' as const,
    due_date: data.due_date ?? null,
    completed_at: null,
    created_at: new Date().toISOString(),
  };
  store.tasks.push(task);
  saveDemoData();
  return { ...task, subtasks: [] };
};

const updateTask = async (id: number, data: UpdateTaskDTO): Promise<Task> => {
  await delay();
  const { tasks } = home();
  const task = tasks.find((row) => row.id === id);
  if (!task) throw new Error('Task not found');
  const { status, ...fields } = data;
  Object.assign(task, fields);
  if (data.notes !== undefined) task.notes = data.notes?.trim() || null;
  if (status !== undefined) {
    const stamp = new Date().toISOString();
    task.status = status;
    task.completed_at = status === 'done' ? stamp : null;
    if (status === 'done') {
      // Finishing a task finishes its subtasks too.
      for (const sub of tasks.filter((row) => row.parent_id === id && row.status !== 'done')) {
        sub.status = 'done';
        sub.completed_at = stamp;
      }
    }
  }
  saveDemoData();
  return { ...task, subtasks: [] };
};

const deleteTask = async (id: number): Promise<{ message: string; id: number }> => {
  await delay();
  const store = home();
  store.tasks = store.tasks.filter((task) => task.id !== id && task.parent_id !== id);
  saveDemoData();
  return { message: 'Task deleted', id };
};

// ── Cookbook ────────────────────────────────────────────────────────────────

function withIngredientIds(store: HomeDemoData, ingredients: CreateDishDTO['ingredients'] = []): Dish['ingredients'] {
  return ingredients
    .filter((i) => i.name.trim())
    .map((i) => ({ id: store.nextIds.ingredient++, name: i.name.trim(), quantity: i.quantity ?? null, unit: i.unit?.trim() || null }));
}

const getDishes = async (): Promise<Dish[]> => {
  await delay();
  return [...home().dishes].sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || a.name.localeCompare(b.name));
};

const createDish = async (data: CreateDishDTO): Promise<Dish> => {
  await delay();
  const store = home();
  const dish: Dish = {
    id: store.nextIds.dish++,
    name: data.name.trim(),
    kind: data.kind ?? 'cook',
    meal_types: data.meal_types ?? [],
    servings: data.servings ?? 1,
    prep_minutes: data.prep_minutes ?? null,
    instructions: data.instructions?.trim() || null,
    is_favorite: data.is_favorite ?? false,
    created_at: new Date().toISOString(),
    ingredients: withIngredientIds(store, data.ingredients),
  };
  store.dishes.push(dish);
  saveDemoData();
  return dish;
};

const updateDish = async (id: number, data: UpdateDishDTO): Promise<Dish> => {
  await delay();
  const store = home();
  const dish = store.dishes.find((row) => row.id === id);
  if (!dish) throw new Error('Dish not found');
  const { ingredients, ...fields } = data;
  Object.assign(dish, fields);
  if (data.instructions !== undefined) dish.instructions = data.instructions?.trim() || null;
  if (ingredients !== undefined) dish.ingredients = withIngredientIds(store, ingredients);
  saveDemoData();
  return { ...dish };
};

const deleteDish = async (id: number): Promise<{ message: string; id: number }> => {
  await delay();
  const store = home();
  store.dishes = store.dishes.filter((dish) => dish.id !== id);
  // Planned meals keep their title but lose the link, as in the database.
  for (const meal of store.meals) {
    if (meal.dish_id === id) { meal.dish_id = null; meal.dish_kind = null; }
  }
  saveDemoData();
  return { message: 'Dish deleted', id };
};

function addIngredients(store: HomeDemoData, items: { name: string; quantity: number | null; unit: string | null }[]): GroceryMergeResult {
  const outcome = mergeIntoList(store.groceries, items, () => store.nextIds.grocery++);
  store.groceries = outcome.list;
  saveDemoData();
  return { added: outcome.added, merged: outcome.merged };
}

const dishToGroceries = async (id: number, servings?: number): Promise<GroceryMergeResult> => {
  await delay();
  const store = home();
  const dish = store.dishes.find((row) => row.id === id);
  if (!dish) throw new Error('Dish not found');
  const factor = servings ? servings / dish.servings : 1;
  return addIngredients(store, dish.ingredients.map((i) => ({
    name: i.name,
    quantity: i.quantity == null ? null : i.quantity * factor,
    unit: i.unit,
  })));
};

// ── Meal plan ───────────────────────────────────────────────────────────────

function resolveMeal(store: HomeDemoData, dishId: number | null | undefined, title: string | null | undefined) {
  if (dishId) {
    const dish = store.dishes.find((row) => row.id === dishId);
    if (!dish) throw new Error('Dish not found');
    return { dish_id: dish.id, title: dish.name, dish_kind: dish.kind };
  }
  if (!title?.trim()) throw new Error('Enter a meal name');
  return { dish_id: null, title: title.trim(), dish_kind: null };
}

const getMeals = async (from: string, to: string): Promise<MealEntry[]> => {
  await delay();
  return home().meals
    .filter((meal) => meal.date >= from && meal.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || SLOT_RANK[a.slot] - SLOT_RANK[b.slot] || a.id - b.id)
    .map((meal) => ({ ...meal }));
};

const createMeal = async (data: CreateMealDTO): Promise<MealEntry> => {
  await delay();
  const store = home();
  const meal: MealEntry = { id: store.nextIds.meal++, date: data.date, slot: data.slot, ...resolveMeal(store, data.dish_id, data.title) };
  store.meals.push(meal);
  saveDemoData();
  return { ...meal };
};

const updateMeal = async (id: number, data: UpdateMealDTO): Promise<MealEntry> => {
  await delay();
  const store = home();
  const meal = store.meals.find((row) => row.id === id);
  if (!meal) throw new Error('Meal not found');
  if (data.date !== undefined) meal.date = data.date;
  if (data.slot !== undefined) meal.slot = data.slot;
  if (data.dish_id !== undefined || data.title !== undefined) Object.assign(meal, resolveMeal(store, data.dish_id, data.title));
  saveDemoData();
  return { ...meal };
};

const deleteMeal = async (id: number): Promise<{ message: string; id: number }> => {
  await delay();
  const store = home();
  store.meals = store.meals.filter((meal) => meal.id !== id);
  saveDemoData();
  return { message: 'Meal removed', id };
};

const mealsToGroceries = async (from: string, to: string): Promise<GroceryMergeResult> => {
  await delay();
  const store = home();
  const items = store.meals
    .filter((meal) => meal.date >= from && meal.date <= to && meal.dish_id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .flatMap((meal) => store.dishes.find((dish) => dish.id === meal.dish_id)?.ingredients ?? []);
  if (items.length === 0) return { added: 0, merged: 0 };
  return addIngredients(store, items);
};

export const mockHomeApi = {
  getGroceries,
  getGrocerySuggestions,
  createGrocery,
  updateGrocery,
  deleteGrocery,
  finishShopping,
  getTasks,
  createTask,
  updateTask,
  deleteTask,
  getDishes,
  createDish,
  updateDish,
  deleteDish,
  dishToGroceries,
  getMeals,
  createMeal,
  updateMeal,
  deleteMeal,
  mealsToGroceries,
};
