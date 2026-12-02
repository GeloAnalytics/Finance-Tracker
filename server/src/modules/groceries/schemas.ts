import { z } from 'zod';
import { nonNegativeAmount, shortText, atLeastOneField } from '../../validation/common';
import { AISLES, MIN_QUANTITY, MAX_QUANTITY } from './service';

// DECIMAL(10,2) with quantity > 0: anything under 0.01 would round to zero.
export const quantity = z.coerce.number()
  .min(MIN_QUANTITY, `Quantity must be at least ${MIN_QUANTITY}`)
  .max(MAX_QUANTITY, `Quantity must be at most ${MAX_QUANTITY}`);
const price = nonNegativeAmount.max(10_000_000);

export const createGrocerySchema = z.object({
  name: z.string().trim().min(1).max(150),
  quantity: quantity.optional().default(1),
  unit: shortText(30).nullable().optional(),
  price: price.optional().default(0),
  aisle: z.enum(AISLES).optional(),
  note: shortText(300).nullable().optional(),
});

export const updateGrocerySchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  quantity: quantity.optional(),
  unit: shortText(30).nullable().optional(),
  price: price.optional(),
  aisle: z.enum(AISLES).optional(),
  note: shortText(300).nullable().optional(),
  is_checked: z.boolean().optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);

export const finishShoppingSchema = z.object({
  log_expense: z.boolean().optional().default(false),
  amount: price.nullable().optional(),
});
