// OneHarbor — Shared TypeScript Interfaces (Client)

import type { Insights } from './utils/insights.js';
import type { Outlook } from './utils/outlook.js';

export interface Category {
  id: number;
  name: string;
  icon: string;
  type: 'income' | 'expense' | 'both';
  budget_group: 'needs' | 'wants' | 'tithes' | 'savings' | 'debt_payments' | null;
  /** Records that would be left uncategorized if it were deleted. */
  use_count?: number;
}

/**
 * Borrowed money raises the balance but is not income. Money lent to someone
 * lowers it without being spent, and comes back as `repaid`.
 */
export type EntryType = 'income' | 'expense' | 'borrowed' | 'lent' | 'repaid';

export interface Transaction {
  id: number;
  type: EntryType;
  amount: number;
  category_id: number | null;
  category_name?: string;
  category_icon?: string;
  description: string | null;
  date: string;
  /** Set when this entry paid a debt, a savings goal, or a bill, or added to a debt. */
  debt_id?: number | null;
  savings_goal_id?: number | null;
  reserve_id?: number | null;
  /** Whose loan it is, for money lent or paid back. */
  loan_id?: number | null;
  from_bill?: boolean;
  wallet_id?: number | null;
  wallet_name?: string | null;
}

export interface CategoryDTO {
  name: string;
  icon?: string;
  budget_group: BudgetGroupKey;
}

export interface Budget {
  /** Null for carried-over money in a month with no limit of its own. */
  id: number | null;
  category_id: number;
  category_name?: string;
  category_icon?: string;
  budget_group?: string;
  amount: number;
  spent?: number;
  carried?: number;
  rollover?: boolean;
}

export interface Debt {
  id: number;
  name: string;
  total_amount: number;
  current_balance: number;
  interest_rate: number;
  minimum_payment: number;
  due_date: number | null;
  is_active: boolean;
}

export interface SavingsGoal {
  id: number;
  name: string;
  target_amount: number;
  current_amount: number;
  deadline: string | null;
  /** The day the money in it becomes spending money; null for real savings. */
  spend_from?: string | null;
  icon: string;
  is_completed: boolean;
}

export interface HealthFactor {
  label: string;
  points: number;
  max: number;
  detail: string;
  /** What would earn full marks, when they have not been. */
  next?: string;
}

/** A pay period: payday to the day before the next, or a calendar month. */
export interface PayPeriod {
  start: string;
  end: string;
  /** Days of the month the account is paid on; empty means calendar months. */
  paydays: number[];
}

export interface DashboardData {
  /** The period today is in. The `monthly_*` figures cover it. */
  period: PayPeriod & { next_payday: string };
  total_balance: number;
  total_income: number;
  total_expenses: number;
  total_saved: number;
  monthly_income: number;
  /** Borrowed this period; in the balance, not in the income. */
  monthly_borrowed: number;
  /** Lent to others, and paid back by them, this period. */
  monthly_lent: number;
  monthly_repaid: number;
  /** What others still owe the user; not in the balance. */
  owed_to_you: { total: number; people: number; late: { name: string; amount: number; due_date: string }[] };
  /** Income received during the trailing 30 days; appropriate for funding the next budget period. */
  budget_income: number;
  monthly_expenses: number;
  monthly_saved: number;
  /** Still in the balance but already spoken for. */
  reserved: { budgets: number; bills: number; set_aside: number; total: number };
  free_to_spend: number;
  /** What has to be paid before the next payday, and what the next pay leaves. */
  outlook: Outlook;
  due_debts: { id: number; name: string; due_day: number; minimum_payment: number; paid_this_month: boolean }[];
  pending_bills_total: number;
  pending_bills_count: number;
  upcoming_bills: { id: number; name: string; amount: number; due_date: string | null; category_name?: string; category_icon?: string }[];
  health_score: number | null;
  health_factors: HealthFactor[];
  /** How the current period is going. */
  current: Insights['current'];
  /** Where things stand over about three months. */
  overall: Insights['overall'];
  recorded: Insights['recorded'];
  month_trend: Insights['months'];
  spending_by_category: { name: string; icon: string; amount: number; color: string; previous: number | null }[];
  monthly_trend: { start: string; income: number; expenses: number; saved: number }[];
  recent_transactions: Transaction[];
  active_debts_total: number;
  savings_progress: number;
}

export interface ChatMessage {
  id?: number;
  role: 'user' | 'advisor';
  content: string;
  created_at?: string;
}

// ── API response envelopes ──────────────────────────────────────────────────

export interface PaginatedTransactions {
  data: Transaction[];
  total: number;
  limit: number;
  offset: number;
}

export interface DebtsResponse {
  data: Debt[];
  total_debt: number;
  count: number;
}

export interface SavingsResponse {
  data: SavingsGoal[];
  total_saved: number;
  total_target: number;
  overall_progress: number;
}

export type BudgetGroupKey = 'needs' | 'wants' | 'tithes' | 'savings' | 'debt_payments';

export interface BudgetAllocation {
  group_key: BudgetGroupKey;
  percentage: number;
}

export interface BudgetGroupSummary {
  budget: number;
  spent: number;
  target_pct: number;
}

export interface BudgetsResponse {
  data: Budget[];
  period: PayPeriod;
  /** Whether the period is, or can be, joined with the next; null when it cannot. */
  join: { joined: boolean; next: { start: string; end: string } } | null;
  total_budget: number;
  allocations: BudgetAllocation[];
  groups: Record<string, BudgetGroupSummary>;
}

export interface BudgetSuggestion {
  total_income: number;
  allocations: BudgetAllocation[];
  suggestion: Record<string, { amount: number; percentage: number; description: string }>;
  categories: Category[];
}

// ── Bills & To-Buy ──────────────────────────────────────────────────────────

export interface BillItem {
  id: number;
  item_type: 'bill' | 'to_buy';
  name: string;
  amount: number;
  due_date: string | null;
  category_id: number | null;
  category_name?: string;
  category_icon?: string;
  status: 'pending' | 'completed';
  notes: string | null;
  /** The expense recorded when this item was paid, if any. */
  paid_transaction_id?: number | null;
  repeat_monthly?: boolean;
  /** Payments still to make, this one included; null has no end. */
  repeat_left?: number | null;
  repeat_day?: number | null;
  next_bill_id?: number | null;
  created_at: string;
}

export interface BillsResponse {
  data: BillItem[];
  total_pending_bills: number;
  total_pending_to_buy: number;
}

export interface CreateBillDTO {
  item_type: 'bill' | 'to_buy';
  name: string;
  amount: number;
  due_date?: string | null;
  category_id?: number | null;
  notes?: string | null;
  repeat_monthly?: boolean;
  repeat_left?: number | null;
}

export type UpdateBillDTO = Partial<CreateBillDTO> & {
  status?: 'pending' | 'completed';
  /** With status 'pending': also delete the recorded expense. */
  remove_payment?: boolean;
};

export interface PayoffPlan {
  method: 'snowball' | 'avalanche';
  /** False when the payments never clear the debts within 30 years. */
  payable: boolean;
  total_months: number;
  total_interest: number;
  total_paid: number;
  monthly_schedule: { month: number; payments: { debt_name: string; payment: number; remaining: number }[] }[];
  order: { name: string; balance: number; rate: number }[];
}

// ── Create/update DTOs ──────────────────────────────────────────────────────

export interface CreateTransactionDTO {
  type: EntryType;
  amount: number;
  category_id: number | null;
  description?: string;
  date?: string;
  wallet_id?: number | null;
  /** Borrowed money only: the debt it adds to, or a new one to list. */
  debt_id?: number;
  new_debt?: boolean;
  /** Money lent or paid back only: whose loan it is, or a new person. */
  loan_id?: number;
  new_loan?: { name: string; due_date?: string | null };
}

export type UpdateTransactionDTO = Partial<Omit<CreateTransactionDTO, 'debt_id' | 'new_debt'>>;

export interface CreateDebtDTO {
  name: string;
  total_amount: number;
  current_balance: number;
  interest_rate: number;
  minimum_payment: number;
  due_date?: number | null;
}

export type UpdateDebtDTO = Partial<CreateDebtDTO> & { is_active?: boolean };

export interface CreateSavingsGoalDTO {
  name: string;
  target_amount: number;
  current_amount?: number;
  deadline?: string | null;
  spend_from?: string | null;
  icon?: string;
}

export type UpdateSavingsGoalDTO = Partial<CreateSavingsGoalDTO> & { is_completed?: boolean };

export interface CreateBudgetDTO {
  category_id: number;
  amount: number;
  /** Any day in the pay period the limit is for. */
  date?: string;
  rollover?: boolean;
}

/** Optional details of a payment made from a bill, debt or goal. */
export interface PaymentDetails {
  date?: string;
  wallet_id?: number | null;
  category_id?: number | null;
  description?: string;
}

// ── Wallets and set-aside money ─────────────────────────────────────────────

export interface Wallet {
  id: number;
  name: string;
  icon: string | null;
  opening_balance: number;
  balance: number;
}

export interface Transfer {
  id: number;
  from_wallet_id: number | null;
  to_wallet_id: number | null;
  amount: number;
  date: string;
  note: string | null;
}

export interface WalletsResponse {
  data: Wallet[];
  total: number;
  unassigned: number;
  transfers: Transfer[];
}

export interface WalletDTO {
  name: string;
  icon?: string;
  opening_balance?: number;
}

export interface TransferDTO {
  from_wallet_id: number | null;
  to_wallet_id: number | null;
  amount: number;
  date?: string;
  note?: string;
}

export interface Reserve {
  id: number;
  name: string;
  icon: string | null;
  amount: number;
}

export interface ReserveDTO {
  name: string;
  icon?: string;
  amount: number;
}
