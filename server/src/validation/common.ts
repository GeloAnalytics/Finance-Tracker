// Building blocks shared by every module's request schemas.
import { z } from 'zod';

export const positiveAmount = z.coerce.number().positive();
export const nonNegativeAmount = z.coerce.number().nonnegative();
export const dateOnly = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD')
  .refine(value => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Date is not valid');

export const shortText = (max: number) => z.string().trim().max(max);
export const atLeastOneField = { message: 'At least one field must be provided for update' };
