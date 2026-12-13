import { z } from 'zod';
import { atLeastOneField } from '../../validation/common';

const title = z.string().trim().max(200);
const body = z.string().max(20000);

export const createNoteSchema = z.object({
  title: title.optional().default(''),
  body: body.optional().default(''),
  pinned: z.boolean().optional().default(false),
});

export const updateNoteSchema = z.object({
  title: title.optional(),
  body: body.optional(),
  pinned: z.boolean().optional(),
}).refine(data => Object.keys(data).length > 0, atLeastOneField);
