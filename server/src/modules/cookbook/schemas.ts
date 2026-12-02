import { z } from 'zod';
import { shortText, atLeastOneField } from '../../validation/common';
import { quantitySchema } from '../groceries';

const mealSlot = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);

const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(150),
  // Same column type as a grocery line, so the same limits.
  quantity: quantitySchema.nullable().optional(),
  unit: shortText(30).nullable().optional(),
});

const dishFields = {
  name: z.string().trim().min(1).max(150),
  kind: z.enum(['cook', 'order']),
  meal_types: z.array(mealSlot).max(4).transform(types => [...new Set(types)]),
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
