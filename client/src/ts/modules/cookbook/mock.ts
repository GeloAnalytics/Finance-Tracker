// Demo-mode cookbook. Follows server/src/modules/cookbook.

import { demoSection, saveDemoData } from '../../demo/mock-store.js';
import { addToDemoGroceryList, type GroceryMergeResult } from '../groceries';
import type { CreateDishDTO, Dish, UpdateDishDTO } from './types.js';

interface CookbookDemo {
  dishes: Dish[];
  nextDishId: number;
  nextIngredientId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

function seed(): CookbookDemo {
  const now = new Date().toISOString();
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
  return { dishes, nextDishId: 5, nextIngredientId: ingredientId };
}

const store = () => demoSection('cookbook', seed);

/** Used by the meal plan's demo API to look dishes up. */
export const demoDishes = (): Dish[] => store().dishes;

function withIngredientIds(state: CookbookDemo, ingredients: CreateDishDTO['ingredients'] = []): Dish['ingredients'] {
  return ingredients
    .filter((i) => i.name.trim())
    .map((i) => ({ id: state.nextIngredientId++, name: i.name.trim(), quantity: i.quantity ?? null, unit: i.unit?.trim() || null }));
}

export const mockCookbookApi = {
  getDishes: async (): Promise<Dish[]> => {
    await delay();
    // Copies, as a real response would be: the page must never edit the store.
    return structuredClone([...store().dishes].sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || a.name.localeCompare(b.name)));
  },

  createDish: async (data: CreateDishDTO): Promise<Dish> => {
    await delay();
    const state = store();
    const dish: Dish = {
      id: state.nextDishId++,
      name: data.name.trim(),
      kind: data.kind ?? 'cook',
      meal_types: data.meal_types ?? [],
      servings: data.servings ?? 1,
      prep_minutes: data.prep_minutes ?? null,
      instructions: data.instructions?.trim() || null,
      is_favorite: data.is_favorite ?? false,
      created_at: new Date().toISOString(),
      ingredients: withIngredientIds(state, data.ingredients),
    };
    state.dishes.push(dish);
    saveDemoData();
    return structuredClone(dish);
  },

  updateDish: async (id: number, data: UpdateDishDTO): Promise<Dish> => {
    await delay();
    const state = store();
    const dish = state.dishes.find((row) => row.id === id);
    if (!dish) throw new Error('Dish not found');
    const { ingredients, ...fields } = data;
    Object.assign(dish, fields);
    if (data.instructions !== undefined) dish.instructions = data.instructions?.trim() || null;
    if (ingredients !== undefined) dish.ingredients = withIngredientIds(state, ingredients);
    saveDemoData();
    return structuredClone(dish);
  },

  deleteDish: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    const state = store();
    state.dishes = state.dishes.filter((dish) => dish.id !== id);
    saveDemoData();
    return { message: 'Dish deleted', id };
  },

  dishToGroceries: async (id: number, servings?: number): Promise<GroceryMergeResult> => {
    await delay();
    const dish = store().dishes.find((row) => row.id === id);
    if (!dish) throw new Error('Dish not found');
    const factor = servings ? servings / dish.servings : 1;
    return addToDemoGroceryList(dish.ingredients.map((i) => ({
      name: i.name,
      quantity: i.quantity == null ? null : i.quantity * factor,
      unit: i.unit,
    })));
  },
};
