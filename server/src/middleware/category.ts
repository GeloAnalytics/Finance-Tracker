import { Request, Response, NextFunction } from 'express';
import { isUsableCategory } from '../services/categories';
import { userIdOf } from '../utils/user';
import { reportError } from '../utils/error-report';

/** Refuses a category_id that belongs to another account. Run after validation. */
export async function requireOwnCategory(req: Request, res: Response, next: NextFunction) {
  const categoryId = req.body?.category_id;
  if (!categoryId) return next();
  try {
    if (!(await isUsableCategory(userIdOf(req), Number(categoryId)))) {
      return res.status(400).json({ error: 'That category no longer exists. Reload and try again.' });
    }
    next();
  } catch (err: any) {
    reportError('Error checking category', err);
    res.status(500).json({ error: 'Failed to check the category' });
  }
}
