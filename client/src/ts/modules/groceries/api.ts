import { request } from '../../http.js';
import type {
  CreateGroceryDTO,
  FinishShoppingResult,
  GroceryItem,
  GroceryResponse,
  GrocerySuggestion,
  UpdateGroceryDTO,
} from './types.js';

export const groceriesApi = {
  getGroceries: () => request<GroceryResponse>('/groceries'),
  getGrocerySuggestions: () => request<GrocerySuggestion[]>('/groceries/suggestions'),
  createGrocery: (data: CreateGroceryDTO) => request<GroceryItem>('/groceries', { method: 'POST', body: JSON.stringify(data) }),
  updateGrocery: (id: number, data: UpdateGroceryDTO) =>
    request<GroceryItem>(`/groceries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteGrocery: (id: number) => request<{ message: string; id: number }>(`/groceries/${id}`, { method: 'DELETE' }),
  finishShopping: (logExpense: boolean, amount?: number | null) =>
    request<FinishShoppingResult>('/groceries/finish', { method: 'POST', body: JSON.stringify({ log_expense: logExpense, amount: amount ?? null }) }),
};
