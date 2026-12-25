import { z } from 'zod';

import { positiveAmount, nonNegativeAmount, dateOnly } from './common';

const recordId = z.coerce.number().int().positive();
const optionalId = recordId.nullable().optional();
const note = z.string().trim().max(500).nullable().optional();

// Auth schemas
export const registerSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(50, 'Username too long')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username may only contain letters, numbers, underscores, dots, or hyphens'),
  email: z.string().trim().email('Invalid email address').max(255),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const loginSchema = z.object({
  identifier: z.string().trim().max(255).optional(),
  email: z.string().trim().max(255).optional(),
  username: z.string().trim().max(50).optional(),
  password: z.string().min(1, 'Password is required').max(128),
});

// Account settings
export const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Enter your current password').max(128),
  new_password: z.string().min(8, 'New password must be at least 8 characters').max(128, 'New password is too long'),
});

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm').max(128),
});

// Transaction schemas
const entryType = z.enum(['income', 'expense', 'borrowed', 'lent', 'repaid']);
const lendingType = (type?: string) => type === 'lent' || type === 'repaid';

// Money lent or paid back only: whose loan it is, or a new person to lend to.
const loanFields = {
  loan_id: optionalId,
  new_loan: z.object({
    name: z.string().trim().min(1).max(100),
    due_date: dateOnly.nullable().optional(),
  }).optional(),
};

export const createTransactionSchema = z.object({
  type: entryType,
  amount: positiveAmount,
  category_id: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  date: dateOnly.optional(),
  wallet_id: optionalId,
  // Borrowed money only: the debt it adds to, or a new one to list.
  debt_id: optionalId,
  new_debt: z.boolean().optional(),
  ...loanFields,
}).refine((data) => data.type === 'borrowed' || (!data.debt_id && !data.new_debt), {
  message: 'Only borrowed money can add to a debt',
}).refine((data) => !(data.debt_id && data.new_debt), {
  message: 'Choose one debt',
}).refine((data) => lendingType(data.type) || (!data.loan_id && !data.new_loan), {
  message: 'Only money lent or paid back belongs to a loan',
}).refine((data) => data.type !== 'lent' || !!data.loan_id !== !!data.new_loan, {
  message: 'Say who you lent it to',
}).refine((data) => data.type !== 'repaid' || (!!data.loan_id && !data.new_loan), {
  message: 'Say who paid you back',
});

export const updateTransactionSchema = z.object({
  type: entryType.optional(),
  amount: positiveAmount.optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  date: dateOnly.optional(),
  wallet_id: optionalId,
  ...loanFields,
}).refine(data => Object.keys(data).length > 0, {
  message: 'At least one field must be provided for update',
}).refine((data) => !(data.loan_id && data.new_loan), {
  message: 'Choose one person',
});

// Debt schemas
export const createDebtSchema = z.object({
  name: z.string().trim().min(1).max(100),
  total_amount: positiveAmount,
  current_balance: nonNegativeAmount,
  interest_rate: nonNegativeAmount.optional().default(0),
  minimum_payment: nonNegativeAmount.optional().default(0),
  due_date: z.coerce.number().int().min(1).max(31).nullable().optional(),
});

export const updateDebtSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  total_amount: positiveAmount.optional(),
  current_balance: nonNegativeAmount.optional(),
  interest_rate: nonNegativeAmount.optional(),
  minimum_payment: nonNegativeAmount.optional(),
  due_date: z.coerce.number().int().min(1).max(31).nullable().optional(),
  is_active: z.boolean().optional(),
}).refine(data => Object.keys(data).length > 0, {
  message: 'At least one field must be provided for update',
});

// Savings schemas
export const createSavingsGoalSchema = z.object({
  name: z.string().trim().min(1).max(100),
  target_amount: positiveAmount,
  current_amount: nonNegativeAmount.optional().default(0),
  deadline: dateOnly.nullable().optional(),
  // The day the money in it becomes spending money.
  spend_from: dateOnly.nullable().optional(),
  icon: z.string().trim().max(10).optional(),
});

export const updateSavingsGoalSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  target_amount: positiveAmount.optional(),
  current_amount: nonNegativeAmount.optional(),
  deadline: dateOnly.nullable().optional(),
  // The day the money in it becomes spending money.
  spend_from: dateOnly.nullable().optional(),
  icon: z.string().trim().max(10).optional(),
  is_completed: z.boolean().optional(),
});

export const contributeSavingsSchema = z.object({
  amount: positiveAmount,
  // False for money that was already set aside and should not be recorded.
  record_transaction: z.boolean().optional().default(true),
  date: dateOnly.optional(),
  wallet_id: optionalId,
  description: note,
});

export const payDebtSchema = z.object({
  amount: positiveAmount,
  date: dateOnly.optional(),
  wallet_id: optionalId,
  category_id: optionalId,
  description: note,
});

// Category schemas (expense categories)
const budgetGroup = z.enum(['needs', 'wants', 'tithes', 'savings', 'debt_payments']);

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(50),
  icon: z.string().trim().max(10).optional(),
  budget_group: budgetGroup,
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(50).optional(),
  icon: z.string().trim().max(10).optional(),
  budget_group: budgetGroup.optional(),
});

// Budget schemas
export const createBudgetSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  amount: nonNegativeAmount,
  date: dateOnly.optional(),
  rollover: z.boolean().optional(),
});

export const copyBudgetsSchema = z.object({
  date: dateOnly.optional(),
});

export const joinPeriodsSchema = z.object({
  date: dateOnly,
  joined: z.boolean(),
});

// Days of the month the account is paid on; an empty list means calendar months.
export const paydaysSchema = z.object({
  days: z.array(z.number().int().min(1).max(31)).max(2)
    .refine(d => d.length < 2 || (d[0] !== d[1] && Math.min(...d) <= 27),
      'Choose two different days, the earlier one no later than the 27th'),
});

// Bills schemas
export const createBillSchema = z.object({
  item_type: z.enum(['bill', 'to_buy']),
  name: z.string().trim().min(1).max(150),
  amount: nonNegativeAmount,
  due_date: dateOnly.nullable().optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  repeat_monthly: z.boolean().optional(),
  repeat_left: z.number().int().min(1).max(600).nullable().optional(),
});

export const updateBillSchema = z.object({
  item_type: z.enum(['bill', 'to_buy']).optional(),
  name: z.string().trim().min(1).max(150).optional(),
  amount: nonNegativeAmount.optional(),
  due_date: dateOnly.nullable().optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  status: z.enum(['pending', 'completed']).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  // With status 'pending': also delete the expense recorded when it was paid.
  remove_payment: z.boolean().optional(),
  repeat_monthly: z.boolean().optional(),
  repeat_left: z.number().int().min(1).max(600).nullable().optional(),
});

export const payBillSchema = z.object({
  create_transaction: z.boolean().optional(),
  // What was paid and when, if not the planned amount today.
  amount: positiveAmount.optional(),
  date: dateOnly.optional(),
  wallet_id: optionalId,
  category_id: optionalId,
  description: note,
});

// Wallets
const openingBalance = z.coerce.number().min(-9_999_999_999).max(9_999_999_999);

export const createWalletSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(50),
  icon: z.string().trim().max(10).optional(),
  opening_balance: openingBalance.optional(),
});

export const updateWalletSchema = createWalletSchema.partial();

export const transferSchema = z.object({
  from_wallet_id: optionalId,
  to_wallet_id: optionalId,
  amount: positiveAmount,
  date: dateOnly.optional(),
  note: z.string().trim().max(200).nullable().optional(),
}).refine(data => (data.from_wallet_id ?? null) !== (data.to_wallet_id ?? null), {
  message: 'Choose two different places',
});

// Money set aside by hand
export const createReserveSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  icon: z.string().trim().max(10).optional(),
  amount: nonNegativeAmount,
});

export const updateReserveSchema = createReserveSchema.partial();

export const spendReserveSchema = z.object({
  amount: positiveAmount,
  category_id: optionalId,
  description: note,
  date: dateOnly.optional(),
  wallet_id: optionalId,
});

// Advisor schema
export const advisorChatSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(4000, 'Message is too long'),
});
