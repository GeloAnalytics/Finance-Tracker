import { Router } from 'express';
import { z } from 'zod';
import { createRateLimiter } from '../middleware/rate-limit';
import { sendReport } from '../utils/error-report';

// Errors in the browser come through here, so the visitor's address never
// reaches Sentry. Only these fields, in these shapes, are passed on.
const schema = z.object({
  type: z.string().regex(/^\w{1,40}$/),
  page: z.string().regex(/^[a-z-]{1,30}$/).optional(),
  frames: z.array(z.object({
    function: z.string().regex(/^[\w$.<>]{1,80}$/),
    filename: z.string().regex(/^\/assets\/[\w.-]{1,100}\.js$/),
    lineno: z.number().int().min(1).max(10_000_000),
    colno: z.number().int().min(0).max(10_000_000),
  })).min(1).max(20),
});

const router = Router();

// Signing in is not needed: the first screens can break too.
router.post(
  '/',
  createRateLimiter({ name: 'client-errors', windowMs: 10 * 60_000, max: 10, message: 'Too many reports.' }),
  createRateLimiter({ name: 'client-errors-all', windowMs: 24 * 60 * 60_000, max: 100, message: 'Too many reports.', key: () => 'all' }),
  (req, res) => {
    const report = schema.safeParse(req.body);
    if (!report.success) return res.status(400).json({ error: 'Invalid report' });
    sendReport({ label: 'Error in the browser', source: 'browser', ...report.data });
    res.status(204).end();
  },
);

export default router;
