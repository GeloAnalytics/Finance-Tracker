import { Request } from 'express';

/**
 * The signed-in account's id. Every query on user data filters by it, so a
 * request without one must fail rather than run unfiltered.
 */
export function userIdOf(req: Request): number {
  const id = req.user?.id;
  if (!Number.isInteger(id) || (id as number) <= 0) {
    throw new Error('Request has no signed-in user');
  }
  return id as number;
}
