import { request, query } from '../../http.js';
import type { GroceryMergeResult } from '../groceries';
import type { CreateMealDTO, MealEntry, UpdateMealDTO } from './types.js';

export const mealsApi = {
  getMeals: (from: string, to: string) => request<MealEntry[]>(`/meals${query({ from, to })}`),
  createMeal: (data: CreateMealDTO) => request<MealEntry>('/meals', { method: 'POST', body: JSON.stringify(data) }),
  updateMeal: (id: number, data: UpdateMealDTO) => request<MealEntry>(`/meals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteMeal: (id: number) => request<{ message: string; id: number }>(`/meals/${id}`, { method: 'DELETE' }),
  mealsToGroceries: (from: string, to: string) =>
    request<GroceryMergeResult>('/meals/shopping-list', { method: 'POST', body: JSON.stringify({ from, to }) }),
};
