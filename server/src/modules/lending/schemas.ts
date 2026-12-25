import { z } from 'zod';
import { atLeastOneField, dateOnly, nonNegativeAmount, positiveAmount } from '../../validation/common';

const name = z.string().trim().min(1).max(100);

export const untrackedLoanSchema = z.object({
  name,
  amount: positiveAmount,
  due_date: dateOnly.nullable().optional(),
});

export const updateLoanSchema = z.object({
  name: name.optional(),
  due_date: dateOnly.nullable().optional(),
  untracked: nonNegativeAmount.optional(),
  forgiven: z.boolean().optional(),
}).refine((data) => Object.keys(data).length > 0, atLeastOneField);
