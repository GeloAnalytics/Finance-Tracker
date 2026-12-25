import { Request, Response } from 'express';
import { getToday } from '../utils/dates';
import { userIdOf } from '../utils/user';
import { loadOverview } from '../services/overview';

export async function getDashboardSummary(req: Request, res: Response) {
  try {
    res.json(await loadOverview(userIdOf(req), getToday(req)));
  } catch (err: any) {
    console.error('Error fetching dashboard:', err.message);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
}
