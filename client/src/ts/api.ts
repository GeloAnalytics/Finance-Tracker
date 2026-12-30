/// <reference types="vite/client" />
// OneHarbor — API Client (fetch wrapper)

import type {
  Category,
  CategoryDTO,
  PaymentDetails,
  Wallet,
  WalletsResponse,
  WalletDTO,
  Transfer,
  TransferDTO,
  Reserve,
  ReserveDTO,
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
import { isDemoMode } from './demo/demo-state.js';
import { request, query } from './http.js';
import { moduleLiveApi } from './modules/registry-api.js';

const liveApi = {
  // Dashboard
  getDashboard: () => request<DashboardData>('/dashboard/summary'),
  getCategories: (type?: string) => request<Category[]>(`/categories${type ? `?type=${type}` : ''}`),

  createCategory: (data: CategoryDTO) => request<Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),
  updateCategory: (id: number, data: Partial<CategoryDTO>) =>
    request<Category>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCategory: (id: number, moveTo?: number) =>
    request<{ message: string; id: number }>(`/categories/${id}${query({ move_to: moveTo })}`, { method: 'DELETE' }),

  // Transactions
  getTransactions: (params?: Record<string, string>) => request<PaginatedTransactions>(`/transactions${query(params)}`),
  createTransaction: (data: CreateTransactionDTO) =>
    request<Transaction>('/transactions', { method: 'POST', body: JSON.stringify(data) }),
  updateTransaction: (id: number, data: UpdateTransactionDTO) =>
    request<Transaction>(`/transactions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTransaction: (id: number) => request<{ message: string; id: number }>(`/transactions/${id}`, { method: 'DELETE' }),

  // Budgets
  getBudgets: (date?: string) => request<BudgetsResponse>(`/budgets${query({ date })}`),
  createBudget: (data: CreateBudgetDTO) => request<BudgetsResponse['data'][number]>('/budgets', { method: 'POST', body: JSON.stringify(data) }),
  copyBudgets: (date: string) =>
    request<{ copied: number }>('/budgets/copy', { method: 'POST', body: JSON.stringify({ date }) }),
  setPaydays: (days: number[]) =>
    request<{ days: number[] }>('/account/paydays', { method: 'PUT', body: JSON.stringify({ days }) }),
  joinPeriods: (date: string, joined: boolean) =>
    request<{ joined: boolean }>('/budgets/join', { method: 'PUT', body: JSON.stringify({ date, joined }) }),
  deleteBudget: (id: number) => request<{ message: string; id: number }>(`/budgets/${id}`, { method: 'DELETE' }),
  suggestBudgets: (income: number) => request<BudgetSuggestion>(`/budgets/suggest?income=${income}`),

  // Debts
  getDebts: () => request<DebtsResponse>('/debts'),
  createDebt: (data: CreateDebtDTO) => request<Debt>('/debts', { method: 'POST', body: JSON.stringify(data) }),
  updateDebt: (id: number, data: UpdateDebtDTO) => request<Debt>(`/debts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDebt: (id: number) => request<{ message: string; id: number }>(`/debts/${id}`, { method: 'DELETE' }),
  payDebt: (id: number, amount: number, details: PaymentDetails = {}) =>
    request<{ debt: Debt; transaction: Transaction }>(`/debts/${id}/pay`, { method: 'POST', body: JSON.stringify({ amount, ...details }) }),
  getPayoffPlan: (method: string, extra?: number) =>
    request<PayoffPlan>(`/debts/payoff?method=${method}${extra ? `&extra_payment=${extra}` : ''}`),

  // Savings
  getSavings: () => request<SavingsResponse>('/savings'),
  createSavingsGoal: (data: CreateSavingsGoalDTO) =>
    request<SavingsGoal>('/savings', { method: 'POST', body: JSON.stringify(data) }),
  updateSavingsGoal: (id: number, data: UpdateSavingsGoalDTO) =>
    request<SavingsGoal>(`/savings/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSavingsGoal: (id: number) => request<{ message: string; id: number }>(`/savings/${id}`, { method: 'DELETE' }),
  contributeSavings: (id: number, amount: number, record = true, details: PaymentDetails = {}) =>
    request<SavingsGoal>(`/savings/${id}/contribute`, { method: 'POST', body: JSON.stringify({ amount, record_transaction: record, ...details }) }),
  withdrawSavings: (id: number, amount: number, record = true, details: PaymentDetails = {}) =>
    request<SavingsGoal>(`/savings/${id}/withdraw`, { method: 'POST', body: JSON.stringify({ amount, record_transaction: record, ...details }) }),

  // Wallets
  getWallets: () => request<WalletsResponse>('/wallets'),
  createWallet: (data: WalletDTO) => request<Wallet>('/wallets', { method: 'POST', body: JSON.stringify(data) }),
  updateWallet: (id: number, data: Partial<WalletDTO>) => request<Wallet>(`/wallets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWallet: (id: number) => request<{ message: string; id: number }>(`/wallets/${id}`, { method: 'DELETE' }),
  createTransfer: (data: TransferDTO) => request<Transfer>('/wallets/transfers', { method: 'POST', body: JSON.stringify(data) }),
  deleteTransfer: (id: number) => request<{ message: string; id: number }>(`/wallets/transfers/${id}`, { method: 'DELETE' }),

  // Money set aside by hand
  getReserves: () => request<{ data: Reserve[]; total: number }>('/reserves'),
  createReserve: (data: ReserveDTO) => request<Reserve>('/reserves', { method: 'POST', body: JSON.stringify(data) }),
  updateReserve: (id: number, data: Partial<ReserveDTO>) => request<Reserve>(`/reserves/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteReserve: (id: number) => request<{ message: string; id: number }>(`/reserves/${id}`, { method: 'DELETE' }),
  spendReserve: (id: number, amount: number, details: PaymentDetails = {}) =>
    request<{ reserve: Reserve; transaction: Transaction }>(`/reserves/${id}/spend`, { method: 'POST', body: JSON.stringify({ amount, ...details }) }),

  // Advisor
  getAdvisorStatus: () => request<{ enabled: boolean }>('/advisor/status'),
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
  payOrBuyItem: (id: number, createTransaction = true, details: PaymentDetails & { amount?: number } = {}) =>
    request<{ item: BillItem; transaction: any }>(`/bills/${id}/pay-or-buy`, { method: 'POST', body: JSON.stringify({ create_transaction: createTransaction, ...details }) }),


  // Feature modules: groceries, tasks, cookbook and meal plan
  ...moduleLiveApi,
};

// Demo mode never touches the real backend — swap in the fully client-side
// mock implementation so every view works identically without a login.
// isDemoMode() is checked per-call (via this Proxy) rather than once at
// module load, since the flag flips at runtime when "Try Live Demo" is
// clicked — long after this module has already been imported and evaluated.
// The mock is only downloaded once the demo is actually used, so signed-in
// users never load it. Every method returns a promise either way.
type Api = typeof liveApi;
let demoModule: Promise<typeof import('./demo/mock-api.js')> | null = null;
const loadDemo = () => (demoModule ??= import('./demo/mock-api.js'));

export const api = new Proxy({} as Api, {
  get(_target, prop: keyof Api) {
    if (!isDemoMode()) return liveApi[prop];
    return (...args: unknown[]) =>
      loadDemo().then(({ mockApi }) => (mockApi[prop] as (...a: unknown[]) => Promise<unknown>)(...args));
  },
});
