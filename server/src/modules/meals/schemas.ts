import { z } from 'zod';
import { dateOnly, atLeastOneField } from '../../validation/common';

const mealSlot = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
const MAX_RANGE_DAYS = 62;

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
}).refine(data => Object.keys(data).length > 0, atLeastOneField)
  // Changing the meal needs something to change it to.
  .refine(data => !('dish_id' in data || 'title' in data) || data.dish_id != null || !!data.title,
    { message: 'Choose a dish or enter a meal name' });

export const mealRangeSchema = z.object({
  from: dateOnly,
  to: dateOnly,
}).refine(data => data.from <= data.to, { message: 'The start date must not be after the end date' })
  .refine(data => (Date.parse(`${data.to}T00:00:00Z`) - Date.parse(`${data.from}T00:00:00Z`)) / 86_400_000 <= MAX_RANGE_DAYS,
    { message: `Choose a range of ${MAX_RANGE_DAYS} days or less` });
