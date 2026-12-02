import { Request, Response, NextFunction } from 'express';
import { ZodType } from 'zod';

const MAX_SERIAL = 2147483647;

/**
 * For router.param('id', validateIdParam): a row id must be a positive 32-bit
 * integer. Anything else would otherwise reach PostgreSQL and come back as a
 * 500 instead of a 400.
 */
export function validateIdParam(_req: Request, res: Response, next: NextFunction, value: string) {
  if (!/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > MAX_SERIAL) {
    return res.status(400).json({ error: 'Invalid id' });
  }
  next();
}

export function validateBody(schema: ZodType) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0]?.message || 'Invalid request body' });
    }
    req.body = result.data;
    next();
  };
}
