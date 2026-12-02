/// <reference types="vite/client" />
// OneHarbor — API Client (fetch wrapper)

import type {
  Category,
  DashboardData,
  PaginatedTransactions,
  Transaction,
  CreateTransactionDTO,
  UpdateTransactionDTO,
  BudgetsResponse,
  BudgetSuggestion,
  CreateBudgetDTO,
  BudgetAllocation,
  DebtsResponse,
  Debt,
  CreateDebtDTO,
  UpdateDebtDTO,
  PayoffPlan,
  SavingsResponse,
  SavingsGoal,
  CreateSavingsGoalDTO,
  UpdateSavingsGoalDTO,
  ChatMessage,
  BillsResponse,
  BillItem,
  CreateBillDTO,
  UpdateBillDTO,
} from './types';
import type {
  GroceryResponse,
  GroceryItem,
  GrocerySuggestion,
  CreateGroceryDTO,
  UpdateGroceryDTO,
  FinishShoppingResult,
  GroceryMergeResult,
  Task,
  CreateTaskDTO,
  UpdateTaskDTO,
  Dish,
  CreateDishDTO,
  UpdateDishDTO,
  MealEntry,
  CreateMealDTO,
  UpdateMealDTO,
} from './types-home';
import { isDemoMode } from './demo/demo-state.js';
import { mockApi } from './demo/mock-api.js';
import { getApiBase } from './config.js';
import { getAuthToken, setAuthToken } from './auth.js';
import { todayString } from './utils/date.js';

const BASE = getApiBase();

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // The server runs in UTC; this is the date the user is actually on.
    'X-Client-Date': todayString(),
    ...(options?.headers as Record<string, string> || {}),
  };
  if (token && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE}${url}`, {
    credentials: 'include',
    ...options,
    headers,
  });
  if (res.status === 401) {
    // Session expired or missing — reload to show the login screen.
    setAuthToken(null);
    window.location.reload();
    throw new Error('Session expired');
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// URLSearchParams would send an unset filter as the text "undefined".
function query(params: Record<string, string | number | undefined> = {}): string {
  const set = Object.entries(params).filter(([, value]) => value !== undefined && value !== '');
  return set.length ? '?' + new URLSearchParams(set.map(([key, value]) => [key, String(value)])).toString() : '';
}

const liveApi = {
  // Dashboard
  getDashboard: () => request<DashboardData>('/dashboard/summary'),
  getCategories: (type?: string) => request<Category[]>(`/categories${type ? `?type=${type}` : ''}`),

  // Transactions
  getTransactions: (params?: Record<string, string>) => request<PaginatedTransactions>(`/transactions${query(params)}`),
  createTransaction: (data: CreateTransactionDTO) =>
    request<Transaction>('/transactions', { method: 'POST', body: JSON.stringify(data) }),
  updateTransaction: (id: number, data: UpdateTransactionDTO) =>
    request<Transaction>(`/transactions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTransaction: (id: number) => request<{ message: string; id: number }>(`/transactions/${id}`, { method: 'DELETE' }),

  // Budgets
  getBudgets: (month?: number, year?: number) => request<BudgetsResponse>(`/budgets${query({ month, year })}`),
  createBudget: (data: CreateBudgetDTO) => request<BudgetsResponse['data'][number]>('/budgets', { method: 'POST', body: JSON.stringify(data) }),
  deleteBudget: (id: number) => request<{ message: string; id: number }>(`/budgets/${id}`, { method: 'DELETE' }),
  suggestBudgets: (income: number) => request<BudgetSuggestion>(`/budgets/suggest?income=${income}`),

  // Debts
  getDebts: () => request<DebtsResponse>('/debts'),
  createDebt: (data: CreateDebtDTO) => request<Debt>('/debts', { method: 'POST', body: JSON.stringify(data) }),
  updateDebt: (id: number, data: UpdateDebtDTO) => request<Debt>(`/debts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDebt: (id: number) => request<{ message: string; id: number }>(`/debts/${id}`, { method: 'DELETE' }),
  getPayoffPlan: (method: string, extra?: number) =>
    request<PayoffPlan>(`/debts/payoff?method=${method}${extra ? `&extra_payment=${extra}` : ''}`),

  // Savings
  getSavings: () => request<SavingsResponse>('/savings'),
  createSavingsGoal: (data: CreateSavingsGoalDTO) =>
    request<SavingsGoal>('/savings', { method: 'POST', body: JSON.stringify(data) }),
  updateSavingsGoal: (id: number, data: UpdateSavingsGoalDTO) =>
    request<SavingsGoal>(`/savings/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSavingsGoal: (id: number) => request<{ message: string; id: number }>(`/savings/${id}`, { method: 'DELETE' }),
  contributeSavings: (id: number, amount: number) =>
    request<SavingsGoal>(`/savings/${id}/contribute`, { method: 'POST', body: JSON.stringify({ amount }) }),

  // Advisor
  sendMessage: (message: string) => request<ChatMessage>('/advisor/chat', { method: 'POST', body: JSON.stringify({ message }) }),
  getChatHistory: () => request<ChatMessage[]>('/advisor/history'),
  clearChatHistory: () => request<{ message: string }>('/advisor/history', { method: 'DELETE' }),

  // Budget Allocations
  getBudgetAllocation: () => request<{ allocations: BudgetAllocation[] }>('/budgets/allocation'),
  updateBudgetAllocation: (allocations: BudgetAllocation[]) =>
    request<{ ok: boolean; allocations: BudgetAllocation[] }>('/budgets/allocation', { method: 'PUT', body: JSON.stringify({ allocations }) }),

  // Bills & To-Buy
  getBills: (params?: { item_type?: string; status?: string }) => request<BillsResponse>(`/bills${query(params)}`),
  createBill: (data: CreateBillDTO) => request<BillItem>('/bills', { method: 'POST', body: JSON.stringify(data) }),
  updateBill: (id: number, data: UpdateBillDTO) => request<BillItem>(`/bills/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBill: (id: number) => request<{ message: string; id: number }>(`/bills/${id}`, { method: 'DELETE' }),
  payOrBuyItem: (id: number, createTransaction?: boolean) =>
    request<{ item: BillItem; transaction: any }>(`/bills/${id}/pay-or-buy`, { method: 'POST', body: JSON.stringify({ create_transaction: createTransaction ?? true }) }),

  // Groceries
  getGroceries: () => request<GroceryResponse>('/groceries'),
  getGrocerySuggestions: () => request<GrocerySuggestion[]>('/groceries/suggestions'),
  createGrocery: (data: CreateGroceryDTO) => request<GroceryItem>('/groceries', { method: 'POST', body: JSON.stringify(data) }),
  updateGrocery: (id: number, data: UpdateGroceryDTO) =>
    request<GroceryItem>(`/groceries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteGrocery: (id: number) => request<{ message: string; id: number }>(`/groceries/${id}`, { method: 'DELETE' }),
  finishShopping: (logExpense: boolean, amount?: number | null) =>
    request<FinishShoppingResult>('/groceries/finish', { method: 'POST', body: JSON.stringify({ log_expense: logExpense, amount: amount ?? null }) }),

  // Tasks
  getTasks: (scope: 'open' | 'done' = 'open') => request<Task[]>(`/tasks${query({ scope })}`),
  createTask: (data: CreateTaskDTO) => request<Task>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id: number, data: UpdateTaskDTO) => request<Task>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTask: (id: number) => request<{ message: string; id: number }>(`/tasks/${id}`, { method: 'DELETE' }),

  // Cookbook
  getDishes: () => request<Dish[]>('/dishes'),
  createDish: (data: CreateDishDTO) => request<Dish>('/dishes', { method: 'POST', body: JSON.stringify(data) }),
  updateDish: (id: number, data: UpdateDishDTO) => request<Dish>(`/dishes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDish: (id: number) => request<{ message: string; id: number }>(`/dishes/${id}`, { method: 'DELETE' }),
  dishToGroceries: (id: number, servings?: number) =>
    request<GroceryMergeResult>(`/dishes/${id}/to-groceries`, { method: 'POST', body: JSON.stringify(servings ? { servings } : {}) }),

  // Meal plan
  getMeals: (from: string, to: string) => request<MealEntry[]>(`/meals${query({ from, to })}`),
  createMeal: (data: CreateMealDTO) => request<MealEntry>('/meals', { method: 'POST', body: JSON.stringify(data) }),
  updateMeal: (id: number, data: UpdateMealDTO) => request<MealEntry>(`/meals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteMeal: (id: number) => request<{ message: string; id: number }>(`/meals/${id}`, { method: 'DELETE' }),
  mealsToGroceries: (from: string, to: string) =>
    request<GroceryMergeResult>('/meals/shopping-list', { method: 'POST', body: JSON.stringify({ from, to }) }),
};

// Demo mode never touches the real backend — swap in the fully client-side
// mock implementation so every view works identically without a login.
// isDemoMode() is checked per-call (via this Proxy) rather than once at
// module load, since the flag flips at runtime when "Try Live Demo" is
// clicked — long after this module has already been imported and evaluated.
export const api = new Proxy({} as typeof liveApi, {
  get(_target, prop: keyof typeof liveApi) {
    return isDemoMode() ? mockApi[prop] : liveApi[prop];
  },
});
