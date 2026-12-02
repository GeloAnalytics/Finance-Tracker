// Demo-mode meal plan. Follows server/src/modules/meals.

import { demoSection, saveDemoData } from '../../demo/mock-store.js';
import { addDays, todayString } from '../../utils/date.js';
import { addToDemoGroceryList, type GroceryMergeResult } from '../groceries';
import { demoDishes } from '../cookbook';
import { weekStart } from './utils.js';
import type { CreateMealDTO, MealEntry, UpdateMealDTO } from './types.js';

/** A stored entry keeps its own title; the dish link and kind are looked up when read. */
type StoredMeal = Omit<MealEntry, 'dish_kind'>;

interface MealsDemo {
  meals: StoredMeal[];
  nextId: number;
}

const delay = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
const SLOT_RANK = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 } as const;

function seed(): MealsDemo {
  const monday = weekStart(todayString());
  const dishes = demoDishes();
  const meal = (id: number, offset: number, slot: StoredMeal['slot'], dishName: string | null, title: string): StoredMeal => ({
    id, date: addDays(monday, offset), slot, dish_id: dishes.find((d) => d.name === dishName)?.id ?? null, title,
  });
  return {
    meals: [
      meal(1, 0, 'breakfast', 'Oatmeal with banana', 'Oatmeal with banana'),
      meal(2, 0, 'dinner', 'Chicken adobo', 'Chicken adobo'),
      meal(3, 1, 'breakfast', 'Tortang talong', 'Tortang talong'),
      meal(4, 1, 'lunch', null, 'Leftover adobo'),
      meal(5, 2, 'dinner', 'Jollibee Chickenjoy', 'Jollibee Chickenjoy'),
      meal(6, 3, 'breakfast', 'Oatmeal with banana', 'Oatmeal with banana'),
      meal(7, 4, 'dinner', 'Chicken adobo', 'Chicken adobo'),
    ],
    nextId: 8,
  };
}

const store = () => demoSection('meals', seed);

// Like the server's join: a deleted dish leaves the entry with its saved title.
function view(meal: StoredMeal): MealEntry {
  const dish = demoDishes().find((d) => d.id === meal.dish_id);
  return { ...meal, dish_id: dish?.id ?? null, title: dish?.name ?? meal.title, dish_kind: dish?.kind ?? null };
}

function resolve(dishId: number | null | undefined, title: string | null | undefined) {
  if (dishId) {
    const dish = demoDishes().find((row) => row.id === dishId);
    if (!dish) throw new Error('Dish not found');
    return { dish_id: dish.id, title: dish.name };
  }
  if (!title?.trim()) throw new Error('Enter a meal name');
  return { dish_id: null, title: title.trim() };
}

export const mockMealsApi = {
  getMeals: async (from: string, to: string): Promise<MealEntry[]> => {
    await delay();
    return store().meals
      .filter((meal) => meal.date >= from && meal.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date) || SLOT_RANK[a.slot] - SLOT_RANK[b.slot] || a.id - b.id)
      .map(view);
  },

  createMeal: async (data: CreateMealDTO): Promise<MealEntry> => {
    await delay();
    const state = store();
    const meal: StoredMeal = { id: state.nextId++, date: data.date, slot: data.slot, ...resolve(data.dish_id, data.title) };
    state.meals.push(meal);
    saveDemoData();
    return view(meal);
  },

  updateMeal: async (id: number, data: UpdateMealDTO): Promise<MealEntry> => {
    await delay();
    const meal = store().meals.find((row) => row.id === id);
    if (!meal) throw new Error('Meal not found');
    if (data.date !== undefined) meal.date = data.date;
    if (data.slot !== undefined) meal.slot = data.slot;
    if (data.dish_id !== undefined || data.title !== undefined) Object.assign(meal, resolve(data.dish_id, data.title));
    saveDemoData();
    return view(meal);
  },

  deleteMeal: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    const state = store();
    state.meals = state.meals.filter((meal) => meal.id !== id);
    saveDemoData();
    return { message: 'Meal removed', id };
  },

  mealsToGroceries: async (from: string, to: string): Promise<GroceryMergeResult> => {
    await delay();
    const dishes = demoDishes();
    const items = store().meals
      .filter((meal) => meal.date >= from && meal.date <= to && meal.dish_id)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      .flatMap((meal) => dishes.find((dish) => dish.id === meal.dish_id)?.ingredients ?? []);
    if (items.length === 0) return { added: 0, merged: 0 };
    return addToDemoGroceryList(items);
  },
};
