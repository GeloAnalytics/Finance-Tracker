import { z } from 'zod';
import { positiveAmount, shortText, atLeastOneField } from '../../validation/common';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must use YYYY-MM');
const amount = positiveAmount.max(9999999999, 'That amount is too large');
const categoryId = z.coerce.number().int().positive().nullable();
const paySlot = z.number().int().min(1).max(4).nullable();

export const createItemSchema = z.object({
  month,
  kind: z.enum(['income', 'expense']),
  name: shortText(100).optional().default(''),
  category_id: categoryId.optional().default(null),
  amount,
  pay_slot: paySlot.optional().default(null),
}).refine((item) => item.name || item.category_id, { message: 'Give it a name or choose a category' });

export const updateItemSchema = z.object({
  name: shortText(100).optional(),
  category_id: categoryId.optional(),
  amount: amount.optional(),
  pay_slot: paySlot.optional(),
}).refine((data) => Object.keys(data).length > 0, atLeastOneField);

export const excludeSchema = z.object({
  month,
  source: z.enum(['bill', 'debt']),
  ref_id: z.number().int().positive().max(2147483647),
  excluded: z.boolean(),
});

export const monthSchema = z.object({ month });
