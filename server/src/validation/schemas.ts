import { z } from 'zod';
import { AISLES } from '../services/grocery';

const positiveAmount = z.coerce.number().positive();
const nonNegativeAmount = z.coerce.number().nonnegative();
const dateOnly = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD')
  .refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Date is not valid');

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

// Transaction schemas
export const createTransactionSchema = z.object({
  type: z.enum(['income', 'expense']),
  amount: positiveAmount,
  category_id: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  date: dateOnly.optional(),
});

export const updateTransactionSchema = z.object({
  type: z.enum(['income', 'expense']).optional(),
  amount: positiveAmount.optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  date: dateOnly.optional(),
}).refine(data => Object.keys(data).length > 0, {
  message: 'At least one field must be provided for update',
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
  icon: z.string().trim().max(10).optional(),
});

export const updateSavingsGoalSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  target_amount: positiveAmount.optional(),
  current_amount: nonNegativeAmount.optional(),
  deadline: dateOnly.nullable().optional(),
  icon: z.string().trim().max(10).optional(),
  is_completed: z.boolean().optional(),
});

export const contributeSavingsSchema = z.object({
  amount: positiveAmount,
});

// Budget schemas
export const createBudgetSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  amount: nonNegativeAmount,
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2020),
});

// Bills schemas
export const createBillSchema = z.object({
  item_type: z.enum(['bill', 'to_buy']),
  name: z.string().trim().min(1).max(150),
  amount: nonNegativeAmount,
  due_date: dateOnly.nullable().optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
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
});

// Advisor schema
export const advisorChatSchema = z.object({
  message: z.string().trim().min(1, 'Message is required').max(4000, 'Message is too long'),
});

// ── Home modules ────────────────────────────────────────────────────────────

const shortText = (max: number) => z.string().trim().max(max);
const optionalUnit = shortText(30).nullable().optional();
const mealSlot = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);

const atLeastOneField = { message: 'At least one field must be provided for update' };

// Groceries
export const createGrocerySchema = z.object({
  name: z.string().trim().min(1).max(150),
  quantity: z.coerce.number().positive().max(100000).optional().default(1),
  unit: optionalUnit,
  price: nonNegativeAmount.max(10_000_000).optional().default(0),
  aisle: z.enum(AISLES).optional(),
  note: shortText(300).nullable().optional(),
});

export const updateGrocerySchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  quantity: z.coerce.number().positive().max(100000).optional(),
  unit: optionalUnit,
  price: nonNegativeAmount.max(10_000_000).optional(),
  aisle: z.enum(AISLES).optional(),
  note: shortText(300).nullable().optional(),
  is_checked: z.boolean().optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);

export const finishShoppingSchema = z.object({
  log_expense: z.boolean().optional().default(false),
  amount: nonNegativeAmount.max(10_000_000).nullable().optional(),
});

// Tasks
const taskPriority = z.enum(['low', 'medium', 'high', 'urgent']);

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  notes: shortText(2000).nullable().optional(),
  priority: taskPriority.optional().default('medium'),
  due_date: dateOnly.nullable().optional(),
  parent_id: z.coerce.number().int().positive().nullable().optional(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: shortText(2000).nullable().optional(),
  priority: taskPriority.optional(),
  due_date: dateOnly.nullable().optional(),
  status: z.enum(['todo', 'doing', 'done']).optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);

// Cookbook
const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(150),
  quantity: z.coerce.number().positive().max(100000).nullable().optional(),
  unit: optionalUnit,
});

const dishFields = {
  name: z.string().trim().min(1).max(150),
  kind: z.enum(['cook', 'order']),
  meal_types: z.array(mealSlot).max(4),
  servings: z.coerce.number().int().min(1).max(100),
  prep_minutes: z.coerce.number().int().min(0).max(1440).nullable(),
  instructions: shortText(5000).nullable(),
  is_favorite: z.boolean(),
  ingredients: z.array(ingredientSchema).max(100),
};

export const createDishSchema = z.object({
  name: dishFields.name,
  kind: dishFields.kind.optional().default('cook'),
  meal_types: dishFields.meal_types.optional().default([]),
  servings: dishFields.servings.optional().default(1),
  prep_minutes: dishFields.prep_minutes.optional(),
  instructions: dishFields.instructions.optional(),
  is_favorite: dishFields.is_favorite.optional().default(false),
  ingredients: dishFields.ingredients.optional().default([]),
});

export const updateDishSchema = z.object({
  name: dishFields.name.optional(),
  kind: dishFields.kind.optional(),
  meal_types: dishFields.meal_types.optional(),
  servings: dishFields.servings.optional(),
  prep_minutes: dishFields.prep_minutes.optional(),
  instructions: dishFields.instructions.optional(),
  is_favorite: dishFields.is_favorite.optional(),
  // When present the ingredient list is replaced.
  ingredients: dishFields.ingredients.optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);

export const dishToGroceriesSchema = z.object({
  servings: z.coerce.number().int().min(1).max(100).optional(),
});

// Meal plan
export const createMealSchema = z.object({
  date: dateOnly,
  slot: mealSlot,
  dish_id: z.coerce.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(150).nullable().optional(),
}).refine(data => data.dish_id != null || !!data.title, { message: 'Choose a dish or enter a meal name' });

export const updateMealSchema = z.object({
  date: dateOnly.optional(),
  slot: mealSlot.optional(),
  dish_id: z.coerce.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(150).nullable().optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);

export const mealRangeSchema = z.object({
  from: dateOnly,
  to: dateOnly,
}).refine(data => data.from <= data.to, { message: 'The start date must not be after the end date' })
  .refine(data => (Date.parse(`${data.to}T00:00:00Z`) - Date.parse(`${data.from}T00:00:00Z`)) / 86_400_000 <= 62,
    { message: 'Choose a range of 62 days or less' });
