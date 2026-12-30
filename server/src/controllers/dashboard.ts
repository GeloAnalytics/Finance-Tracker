import { Request, Response } from 'express';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { loadOverview } from '../services/overview';
import { reportError } from '../utils/error-report';

export async function getDashboardSummary(req: Request, res: Response) {
  try {
    res.json(await loadOverview(userIdOf(req), getToday(req)));
  } catch (err: any) {
    reportError('Error fetching dashboard', err);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
}
