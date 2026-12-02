import { request } from '../../http.js';
import type { GroceryMergeResult } from '../groceries';
import type { CreateDishDTO, Dish, UpdateDishDTO } from './types.js';

export const cookbookApi = {
  getDishes: () => request<Dish[]>('/dishes'),
  createDish: (data: CreateDishDTO) => request<Dish>('/dishes', { method: 'POST', body: JSON.stringify(data) }),
  updateDish: (id: number, data: UpdateDishDTO) => request<Dish>(`/dishes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDish: (id: number) => request<{ message: string; id: number }>(`/dishes/${id}`, { method: 'DELETE' }),
  dishToGroceries: (id: number, servings?: number) =>
    request<GroceryMergeResult>(`/dishes/${id}/to-groceries`, { method: 'POST', body: JSON.stringify(servings ? { servings } : {}) }),
};
