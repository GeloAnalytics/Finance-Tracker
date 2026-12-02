// OneHarbor — Demo Mode seed data for groceries, tasks, cookbook and meals.

import type { Dish, GroceryItem, MealEntry, Task } from '../types-home.js';
import { addDays, todayString } from '../utils/date.js';
import { weekStart } from '../utils/meals.js';

export interface HomeDemoData {
  groceries: GroceryItem[];
  /** Items from finished trips, kept so they can be suggested again. */
  groceryHistory: (GroceryItem & { archived_at: string })[];
  /** Tasks and subtasks together; subtasks carry a parent_id. */
  tasks: Omit<Task, 'subtasks'>[];
  dishes: Dish[];
  meals: MealEntry[];
  nextIds: { grocery: number; task: number; dish: number; ingredient: number; meal: number };
}

export function createHomeSeed(): HomeDemoData {
  const today = todayString();
  const now = new Date().toISOString();

  const grocery = (id: number, name: string, quantity: number, unit: string | null, price: number, aisle: GroceryItem['aisle'], checked = false): GroceryItem => ({
    id, name, quantity, unit, price, aisle, is_checked: checked, note: null, created_at: now,
  });
  const groceries = [
    grocery(1, 'Bananas', 6, 'pcs', 60, 'produce'),
    grocery(2, 'Chicken thighs', 1, 'kg', 240, 'meat'),
    grocery(3, 'Fresh milk', 2, 'L', 190, 'dairy'),
    grocery(4, 'Jasmine rice', 5, 'kg', 330, 'pantry'),
    grocery(5, 'Eggs', 1, 'dozen', 120, 'dairy', true),
    grocery(6, 'Dishwashing liquid', 1, 'bottle', 85, 'household'),
  ];
  const groceryHistory = [
    { ...grocery(7, 'Pandesal', 10, 'pcs', 50, 'bakery'), archived_at: addDays(today, -6) },
    { ...grocery(8, 'Tomatoes', 4, 'pcs', 40, 'produce'), archived_at: addDays(today, -6) },
  ];

  const task = (id: number, title: string, priority: Task['priority'], due: string | null, extra: Partial<Task> = {}): Omit<Task, 'subtasks'> => ({
    id, parent_id: null, title, notes: null, priority, status: 'todo', due_date: due, completed_at: null, created_at: now, ...extra,
  });
  const tasks = [
    task(1, 'Renew passport', 'high', addDays(today, 12), { notes: 'Bring the old passport and two ID photos.' }),
    task(2, 'Book appointment online', 'high', addDays(today, 2), { parent_id: 1, status: 'done', completed_at: now }),
    task(3, 'Get ID photos taken', 'medium', addDays(today, 6), { parent_id: 1 }),
    task(4, 'Fill in the application form', 'medium', addDays(today, 8), { parent_id: 1 }),
    task(5, 'Pay the electric bill', 'urgent', today),
    task(6, 'Call the dentist', 'medium', addDays(today, 3)),
    task(7, 'Clean out the garage', 'low', null),
    task(8, 'Water the plants', 'low', addDays(today, -1)),
    task(9, 'Reply to landlord', 'medium', addDays(today, -3), { status: 'done', completed_at: now }),
  ];

  let ingredientId = 1;
  const ingredient = (name: string, quantity: number | null, unit: string | null) => ({ id: ingredientId++, name, quantity, unit });
  const dishes: Dish[] = [
    {
      id: 1, name: 'Chicken adobo', kind: 'cook', meal_types: ['lunch', 'dinner'], servings: 4, prep_minutes: 45,
      instructions: 'Marinate the chicken in soy sauce, vinegar and garlic. Simmer with bay leaves and peppercorns until tender.',
      is_favorite: true, created_at: now,
      ingredients: [ingredient('Chicken thighs', 1, 'kg'), ingredient('Soy sauce', 0.5, 'cup'), ingredient('Vinegar', 0.25, 'cup'), ingredient('Garlic', 1, 'head'), ingredient('Bay leaves', 3, 'pcs')],
    },
    {
      id: 2, name: 'Tortang talong', kind: 'cook', meal_types: ['breakfast', 'lunch'], servings: 2, prep_minutes: 20,
      instructions: 'Grill the eggplants, peel, flatten, dip in beaten egg and fry.',
      is_favorite: false, created_at: now,
      ingredients: [ingredient('Eggplant', 3, 'pcs'), ingredient('Eggs', 3, 'pcs'), ingredient('Cooking oil', null, null)],
    },
    {
      id: 3, name: 'Oatmeal with banana', kind: 'cook', meal_types: ['breakfast'], servings: 1, prep_minutes: 5,
      instructions: null, is_favorite: false, created_at: now,
      ingredients: [ingredient('Oats', 0.5, 'cup'), ingredient('Fresh milk', 1, 'cup'), ingredient('Bananas', 1, 'pcs')],
    },
    {
      id: 4, name: 'Jollibee Chickenjoy', kind: 'order', meal_types: ['dinner'], servings: 1, prep_minutes: null,
      instructions: null, is_favorite: false, created_at: now, ingredients: [],
    },
  ];

  const monday = weekStart(today);
  const meal = (id: number, offset: number, slot: MealEntry['slot'], dishId: number | null, title: string): MealEntry => ({
    id, date: addDays(monday, offset), slot, dish_id: dishId, title, dish_kind: dishId ? (dishes.find((d) => d.id === dishId)?.kind ?? null) : null,
  });
  const meals = [
    meal(1, 0, 'breakfast', 3, 'Oatmeal with banana'),
    meal(2, 0, 'dinner', 1, 'Chicken adobo'),
    meal(3, 1, 'breakfast', 2, 'Tortang talong'),
    meal(4, 1, 'lunch', null, 'Leftover adobo'),
    meal(5, 2, 'dinner', 4, 'Jollibee Chickenjoy'),
    meal(6, 3, 'breakfast', 3, 'Oatmeal with banana'),
    meal(7, 4, 'dinner', 1, 'Chicken adobo'),
  ];

  return {
    groceries,
    groceryHistory,
    tasks,
    dishes,
    meals,
    nextIds: { grocery: 9, task: 10, dish: 5, ingredient: ingredientId, meal: 8 },
  };
}
