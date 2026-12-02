import { z } from 'zod';
import { dateOnly, shortText, atLeastOneField } from '../../validation/common';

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
